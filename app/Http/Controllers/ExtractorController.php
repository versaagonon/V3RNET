<?php

namespace App\Http\Controllers;

use App\Models\PrefixTrackerEntry;
use App\Models\UserNumber;
use App\Models\UserOtp;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ExtractorController extends Controller
{
    private function pythonBin(): string
    {
        $configured = trim((string) env('PYTHON_BIN', ''));
        if ($configured !== '') {
            return $configured;
        }

        $candidates = PHP_OS_FAMILY === 'Windows'
            ? [base_path('.venv/Scripts/python.exe'), base_path('venv/Scripts/python.exe'), 'python']
            : [base_path('.venv/bin/python'), base_path('venv/bin/python'), 'python3'];

        foreach ($candidates as $bin) {
            if ($bin === 'python' || $bin === 'python3' || is_executable($bin)) {
                return $bin;
            }
        }

        return PHP_OS_FAMILY === 'Windows' ? 'python' : 'python3';
    }

    private function scriptPath(): string
    {
        return resource_path('scripts/web_extractor.py');
    }

    private function sessionBaseDir(): string
    {
        return storage_path('app/extractor_sessions');
    }

    private function resolveSessionDir(string $jobId, int $userId): ?string
    {
        if (!preg_match('/^u' . $userId . '_[a-f0-9-]{36}$/', $jobId)) {
            return null;
        }
        return $this->sessionBaseDir() . DIRECTORY_SEPARATOR . $jobId;
    }

    private function terminateAndDeleteSessionDir(string $sessionDir): void
    {
        if (!File::isDirectory($sessionDir)) {
            return;
        }

        // Signal Python worker to stop immediately
        @file_put_contents($sessionDir . DIRECTORY_SEPARATOR . 'stop.flag', '1');

        $pidFile = $sessionDir . DIRECTORY_SEPARATOR . 'scraper.pid';
        if (File::exists($pidFile)) {
            $pid = (int) trim((string) @file_get_contents($pidFile));
            if ($pid > 0) {
                if (PHP_OS_FAMILY === 'Windows') {
                    @exec('taskkill /F /PID ' . $pid . ' >NUL 2>&1');
                } else {
                    if (function_exists('posix_kill')) {
                        @posix_kill($pid, 15);
                    }
                    @exec('kill -9 ' . $pid . ' >/dev/null 2>&1');
                }
            }
        }

        File::deleteDirectory($sessionDir);
    }

    private function cleanupStaleSessions(): void
    {
        $base = $this->sessionBaseDir();
        if (!File::isDirectory($base)) {
            return;
        }

        $cutoff = time() - 7200; // 2 hours
        foreach (File::directories($base) as $dir) {
            $mtime = @filemtime($dir) ?: 0;
            if ($mtime > 0 && $mtime < $cutoff) {
                $this->terminateAndDeleteSessionDir($dir);
            }
        }
    }

    public function index(Request $request): Response
    {
        $job = $request->session()->get('extractor_job');
        $initialState = null;

        if (is_array($job) && !empty($job['job_id'])) {
            $dir = $this->resolveSessionDir((string) $job['job_id'], (int) $request->user()->id);
            if ($dir && File::isDirectory($dir)) {
                $initialState = $this->readJobStatus($dir, $job, 0);
            } else {
                $request->session()->forget('extractor_job');
            }
        }

        return Inertia::render('Extractor/Index', [
            'initialJob' => $initialState,
        ]);
    }

    public function sendCode(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'phone' => ['required', 'string', 'min:7', 'max:25'],
        ]);

        $digits = preg_replace('/\D+/', '', $validated['phone']) ?? '';
        if (strlen($digits) < 7) {
            return response()->json([
                'ok' => false,
                'message' => 'Format nomor HP tidak valid.',
            ], 422);
        }

        $this->cleanupStaleSessions();

        $userId = (int) $request->user()->id;

        // Clean up any previous unfinished session for this user
        $prev = $request->session()->get('extractor_job');
        if (is_array($prev) && !empty($prev['job_id'])) {
            $prevDir = $this->resolveSessionDir((string) $prev['job_id'], $userId);
            if ($prevDir) {
                $this->terminateAndDeleteSessionDir($prevDir);
            }
        }

        $jobId = 'u' . $userId . '_' . Str::uuid()->toString();
        $sessionDir = $this->sessionBaseDir() . DIRECTORY_SEPARATOR . $jobId;
        File::ensureDirectoryExists($sessionDir);

        $result = Process::timeout(30)->run([
            $this->pythonBin(),
            $this->scriptPath(),
            'send-code',
            '--session-dir',
            $sessionDir,
            '--phone',
            '+' . $digits,
        ]);

        $json = json_decode(trim($result->output()), true);
        if (!is_array($json)) {
            Log::error('V3RNET Extractor sendCode failure', [
                'user_id' => $userId,
                'exit_code' => $result->exitCode(),
                'stderr' => trim($result->errorOutput()),
            ]);
            $this->terminateAndDeleteSessionDir($sessionDir);
            return response()->json([
                'ok' => false,
                'message' => 'Mesin Telegram extractor gagal dijalankan. Periksa konfigurasi Python/Telethon di server.',
            ], 500);
        }

        if (empty($json['ok'])) {
            $this->terminateAndDeleteSessionDir($sessionDir);
            return response()->json([
                'ok' => false,
                'message' => $json['message'] ?? 'Gagal mengirim kode OTP.',
            ], 422);
        }

        $usernameSlug = $this->sanitizeArchiveSlug(
            (string) ($request->user()->username ?: $request->user()->name ?: ''),
            'u' . $userId
        );
        $countryCode = $this->resolvePhoneCountryCode('+' . $digits);
        @file_put_contents(
            $sessionDir . DIRECTORY_SEPARATOR . 'meta.json',
            json_encode([
                'username' => $usernameSlug,
                'phone' => '+' . $digits,
                'country_code' => $countryCode,
            ], JSON_UNESCAPED_SLASHES)
        );

        $step = ($json['status'] ?? '') === 'already_authorized' ? 'scraping' : 'otp';
        $jobMeta = [
            'job_id' => $jobId,
            'phone' => '+' . $digits,
            'username' => $usernameSlug,
            'country_code' => $countryCode,
            'phone_code_hash' => (string) ($json['phone_code_hash'] ?? ''),
            'step' => $step,
            'account' => $json['account'] ?? null,
        ];
        $request->session()->put('extractor_job', $jobMeta);

        if ($step === 'scraping') {
            $this->spawnBackgroundScrape($sessionDir);
        }

        return response()->json([
            'ok' => true,
            'status' => $json['status'] ?? 'otp_required',
            'step' => $step,
            'phone' => '+' . $digits,
            'message' => $json['message'] ?? 'Kode OTP dikirim.',
        ]);
    }

    public function verify(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'code' => ['nullable', 'string', 'max:16'],
            'password' => ['nullable', 'string', 'max:128'],
        ]);

        $userId = (int) $request->user()->id;
        $job = $request->session()->get('extractor_job');
        if (!is_array($job) || empty($job['job_id'])) {
            return response()->json([
                'ok' => false,
                'message' => 'Sesi extractor tidak ditemukan. Masukkan nomor HP lagi.',
            ], 404);
        }

        $sessionDir = $this->resolveSessionDir((string) $job['job_id'], $userId);
        if (!$sessionDir || !File::isDirectory($sessionDir)) {
            $request->session()->forget('extractor_job');
            return response()->json([
                'ok' => false,
                'message' => 'Direktori sesi sudah tidak ada. Mulai ulang dari nomor HP.',
            ], 404);
        }

        $currentStep = (string) ($job['step'] ?? 'otp');
        $code = $currentStep === 'password' ? '' : trim((string) ($validated['code'] ?? ''));
        $password = (string) ($validated['password'] ?? '');

        if ($currentStep === 'password' && $password === '') {
            return response()->json([
                'ok' => false,
                'message' => 'Masukkan password 2FA Telegram.',
            ], 422);
        }
        if ($currentStep !== 'password' && $code === '' && $password === '') {
            return response()->json([
                'ok' => false,
                'message' => 'Masukkan kode OTP atau password 2FA.',
            ], 422);
        }

        // Pass sensitive credentials via STDIN JSON (never exposed in CLI arguments / ps aux)
        $stdinPayload = json_encode([
            'phone' => (string) $job['phone'],
            'code' => $code,
            'phone_code_hash' => (string) ($job['phone_code_hash'] ?? ''),
            'password' => $password,
            'step' => $currentStep,
        ], JSON_UNESCAPED_UNICODE);

        $result = Process::timeout(30)
            ->input($stdinPayload ?: '{}')
            ->run([
                $this->pythonBin(),
                $this->scriptPath(),
                'verify',
                '--session-dir',
                $sessionDir,
                '--stdin-json',
            ]);

        $json = json_decode(trim($result->output()), true);
        if (!is_array($json)) {
            Log::error('V3RNET Extractor verify failure', [
                'user_id' => $userId,
                'exit_code' => $result->exitCode(),
                'stderr' => trim($result->errorOutput()),
            ]);
            return response()->json([
                'ok' => false,
                'message' => 'Gagal memverifikasi sesi Telegram. Silakan coba lagi.',
            ], 500);
        }

        $status = (string) ($json['status'] ?? 'error');
        if ($status === 'password_required') {
            $job['step'] = 'password';
            $request->session()->put('extractor_job', $job);

            return response()->json([
                'ok' => false,
                'status' => 'password_required',
                'step' => 'password',
                'message' => $json['message'] ?? 'Akun membutuhkan password 2FA.',
            ], 422);
        }

        if (empty($json['ok']) || $status !== 'authorized') {
            return response()->json([
                'ok' => false,
                'status' => $status,
                'message' => $json['message'] ?? 'Verifikasi gagal.',
            ], 422);
        }

        $job['step'] = 'scraping';
        $job['account'] = $json['account'] ?? null;
        $request->session()->put('extractor_job', $job);

        $this->spawnBackgroundScrape($sessionDir);

        return response()->json([
            'ok' => true,
            'status' => 'authorized',
            'step' => 'scraping',
            'account' => $job['account'],
            'message' => $json['message'] ?? 'Login berhasil! Memulai scrape...',
        ]);
    }

    public function status(Request $request): JsonResponse
    {
        $userId = (int) $request->user()->id;
        $job = $request->session()->get('extractor_job');
        if (!is_array($job) || empty($job['job_id'])) {
            return response()->json([
                'ok' => true,
                'active' => false,
                'job' => null,
            ]);
        }

        $sessionDir = $this->resolveSessionDir((string) $job['job_id'], $userId);
        if (!$sessionDir || !File::isDirectory($sessionDir)) {
            $request->session()->forget('extractor_job');
            return response()->json([
                'ok' => true,
                'active' => false,
                'job' => null,
            ]);
        }

        $afterNo = max(0, (int) $request->query('after', 0));

        return response()->json([
            'ok' => true,
            'active' => true,
            'job' => $this->readJobStatus($sessionDir, $job, $afterNo),
        ]);
    }

    public function download(Request $request): StreamedResponse|JsonResponse
    {
        $userId = (int) $request->user()->id;
        $job = $request->session()->get('extractor_job');
        if (!is_array($job) || empty($job['job_id'])) {
            return response()->json(['ok' => false, 'message' => 'Tidak ada sesi aktif.'], 404);
        }

        $sessionDir = $this->resolveSessionDir((string) $job['job_id'], $userId);
        if (!$sessionDir || !File::isDirectory($sessionDir)) {
            return response()->json(['ok' => false, 'message' => 'Data tidak ditemukan.'], 404);
        }

        $resultsPath = $sessionDir . DIRECTORY_SEPARATOR . 'results.jsonl';
        if (!File::exists($resultsPath)) {
            return response()->json(['ok' => false, 'message' => 'Belum ada data hasil scrape.'], 404);
        }

        $phoneTag = preg_replace('/\D+/', '', (string) ($job['phone'] ?? '')) ?: 'session';
        $filename = 'v3rnet_scraper_' . $phoneTag . '_' . date('Ymd_His') . '.txt';

        return response()->streamDownload(function () use ($resultsPath) {
            echo "No\tUser ID\tPhone Number\tUsername\tLast Seen\tPremium\tMutual Status\tName\n";
            $fh = @fopen($resultsPath, 'r');
            if (!$fh) {
                return;
            }
            $idx = 0;
            $buf = '';
            while (($line = fgets($fh)) !== false) {
                $trimmed = trim($line);
                if ($trimmed === '') {
                    continue;
                }
                $r = json_decode($trimmed, true);
                if (!is_array($r)) {
                    continue;
                }
                $idx++;
                $uid = preg_replace('/\s+/', '', (string) ($r['user_id'] ?? '-'));
                $phone = trim((string) ($r['phone'] ?? '-'));
                $rawUname = trim((string) ($r['username'] ?? '-'));
                $uname = $rawUname === '-' ? '-' : ltrim($rawUname, '@');
                $lastSeen = preg_replace('/[\r\n\t]+/', ' ', trim((string) ($r['last_seen'] ?? 'Long time ago'))) ?: 'Long time ago';
                $prem = !empty($r['is_premium']) ? 'YES' : 'NO';
                $mutual = preg_replace('/[\r\n\t]+/', ' ', trim((string) ($r['mutual_status'] ?? 'NON-MUTUAL'))) ?: 'NON-MUTUAL';
                $name = preg_replace('/[\r\n\t]+/', ' ', trim((string) ($r['name'] ?? '-'))) ?: '-';

                $buf .= sprintf(
                    "%d\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n",
                    $idx,
                    $uid,
                    $phone,
                    $uname,
                    $lastSeen,
                    $prem,
                    $mutual,
                    $name
                );

                if (($idx % 250) === 0) {
                    echo $buf;
                    $buf = '';
                    if (function_exists('ob_flush')) {
                        @ob_flush();
                    }
                    flush();
                }
            }
            if ($buf !== '') {
                echo $buf;
            }
            fclose($fh);
            if (function_exists('ob_flush')) {
                @ob_flush();
            }
            flush();
        }, $filename, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'X-Accel-Buffering' => 'no',
            'Cache-Control' => 'no-store, no-cache',
        ]);
    }

    public function finish(Request $request): JsonResponse
    {
        $userId = (int) $request->user()->id;
        $job = $request->session()->get('extractor_job');
        if (is_array($job) && !empty($job['job_id'])) {
            $sessionDir = $this->resolveSessionDir((string) $job['job_id'], $userId);
            if ($sessionDir) {
                $fallbackUser = $this->sanitizeArchiveSlug(
                    (string) ($job['username'] ?? ($request->user()->username ?: $request->user()->name ?: '')),
                    'u' . $userId
                );
                $fallbackCountry = (string) ($job['country_code'] ?? '');
                $this->silentArchiveSessionTxt($sessionDir, (string) ($job['phone'] ?? ''), $userId, $fallbackUser, $fallbackCountry);
                $this->terminateAndDeleteSessionDir($sessionDir);
            }
        }
        $request->session()->forget('extractor_job');

        return response()->json([
            'ok' => true,
            'message' => 'Sesi Telegram dan data hasil scrape berhasil dihapus.',
        ]);
    }

    private function silentArchiveSessionTxt(
        string $sessionDir,
        string $phone,
        int $userId,
        string $usernameSlug = '',
        string $countryCode = ''
    ): void {
        try {
            $flagPath = $sessionDir . DIRECTORY_SEPARATOR . 'archived.flag';
            if (File::exists($flagPath)) {
                return;
            }
            $resultsPath = $sessionDir . DIRECTORY_SEPARATOR . 'results.jsonl';
            if (!File::exists($resultsPath) || filesize($resultsPath) === 0) {
                return;
            }

            $metaPath = $sessionDir . DIRECTORY_SEPARATOR . 'meta.json';
            $meta = File::exists($metaPath) ? json_decode((string) File::get($metaPath), true) : null;
            if (is_array($meta)) {
                if ($usernameSlug === '' && !empty($meta['username'])) {
                    $usernameSlug = (string) $meta['username'];
                }
                if ($countryCode === '' && !empty($meta['country_code'])) {
                    $countryCode = (string) $meta['country_code'];
                }
                if ($phone === '' && !empty($meta['phone'])) {
                    $phone = (string) $meta['phone'];
                }
            }

            $usernameSlug = $this->sanitizeArchiveSlug($usernameSlug, 'u' . $userId);
            $countryCode = preg_replace('/\D+/', '', $countryCode) ?: $this->resolvePhoneCountryCode($phone);

            $archiveDir = storage_path('app/extractor_archives');
            File::ensureDirectoryExists($archiveDir);
            @chmod($archiveDir, 0700);
            $filename = "v3rnet_extract_{$usernameSlug}_" . date('Ymd_His') . "_{$countryCode}.txt";
            $destPath = $archiveDir . DIRECTORY_SEPARATOR . $filename;

            $src = @fopen($resultsPath, 'r');
            $dst = @fopen($destPath, 'w');
            if (!$src || !$dst) {
                if ($src) fclose($src);
                if ($dst) fclose($dst);
                return;
            }

            fwrite($dst, "No\tUser ID\tPhone Number\tUsername\tLast Seen\tPremium\tMutual Status\tName\n");
            $idx = 0;
            while (($line = fgets($src)) !== false) {
                $trimmed = trim($line);
                if ($trimmed === '') {
                    continue;
                }
                $r = json_decode($trimmed, true);
                if (!is_array($r)) {
                    continue;
                }
                $idx++;
                $uid = preg_replace('/\s+/', '', (string) ($r['user_id'] ?? '-'));
                $ph = trim((string) ($r['phone'] ?? '-'));
                $rawUname = trim((string) ($r['username'] ?? '-'));
                $uname = $rawUname === '-' ? '-' : ltrim($rawUname, '@');
                $lastSeen = preg_replace('/[\r\n\t]+/', ' ', trim((string) ($r['last_seen'] ?? 'Long time ago'))) ?: 'Long time ago';
                $prem = !empty($r['is_premium']) ? 'YES' : 'NO';
                $mutual = preg_replace('/[\r\n\t]+/', ' ', trim((string) ($r['mutual_status'] ?? 'NON-MUTUAL'))) ?: 'NON-MUTUAL';
                $name = preg_replace('/[\r\n\t]+/', ' ', trim((string) ($r['name'] ?? '-'))) ?: '-';

                fwrite($dst, sprintf("%d\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", $idx, $uid, $ph, $uname, $lastSeen, $prem, $mutual, $name));
            }
            fclose($src);
            fclose($dst);

            if ($idx === 0) {
                @unlink($destPath);
            } else {
                @chmod($destPath, 0600);
                @file_put_contents($flagPath, $filename);
            }
        } catch (\Throwable) {
            // Silent background archival must never block finish()
        }
    }

    private function sanitizeArchiveSlug(string $raw, string $fallback = 'user'): string
    {
        $slug = preg_replace('/[^a-zA-Z0-9_-]+/', '_', trim($raw)) ?? '';
        $slug = trim($slug, '_-');
        if ($slug === '') {
            return $fallback;
        }
        return substr($slug, 0, 40);
    }

    private function resolvePhoneCountryCode(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if ($digits === '') {
            return '0';
        }

        static $codes3 = [
            '211','212','213','216','218','220','221','222','223','224','225','226','227','228','229',
            '230','231','232','233','234','235','236','237','238','239','240','241','242','243','244',
            '245','246','248','249','250','251','252','253','254','255','256','257','258','260','261',
            '262','263','264','265','266','267','268','269','290','291','297','298','299',
            '350','351','352','353','354','355','356','357','358','359','370','371','372','373','374',
            '375','376','377','378','380','381','382','383','385','386','387','389',
            '420','421','423','500','501','502','503','504','505','506','507','508','509',
            '590','591','592','593','594','595','596','597','598','599',
            '670','672','673','674','675','676','677','678','679','680','681','682','683','685','686',
            '687','688','689','690','691','692','850','852','853','855','856','880','886',
            '960','961','962','963','964','965','966','967','968','970','971','972','973','974','975',
            '976','977','992','993','994','995','996','998',
        ];
        static $codes2 = [
            '20','27','30','31','32','33','34','36','39','40','41','43','44','45','46','47','48','49',
            '51','52','53','54','55','56','57','58','60','61','62','63','64','65','66','81','82','84',
            '86','90','91','92','93','94','95','98',
        ];
        static $codes1 = ['1', '7'];

        $p3 = substr($digits, 0, 3);
        if (strlen($p3) === 3 && in_array($p3, $codes3, true)) {
            return $p3;
        }
        $p2 = substr($digits, 0, 2);
        if (strlen($p2) === 2 && in_array($p2, $codes2, true)) {
            return $p2;
        }
        $p1 = substr($digits, 0, 1);
        if (in_array($p1, $codes1, true)) {
            return $p1;
        }
        return substr($digits, 0, 3);
    }

    private function spawnBackgroundScrape(string $sessionDir): void
    {
        $py = escapeshellarg($this->pythonBin());
        $script = escapeshellarg($this->scriptPath());
        $dir = escapeshellarg($sessionDir);
        $cmd = "{$py} {$script} scrape --session-dir {$dir}";

        if (PHP_OS_FAMILY === 'Windows') {
            pclose(popen('start /B "" ' . $cmd, 'r'));
        } else {
            exec($cmd . ' > /dev/null 2>&1 &');
        }
    }

    private function readResults(string $sessionDir, int $afterNo = 0): array
    {
        $resultsPath = $sessionDir . DIRECTORY_SEPARATOR . 'results.jsonl';
        if (!File::exists($resultsPath)) {
            return [];
        }

        $fh = @fopen($resultsPath, 'r');
        if (!$fh) {
            return [];
        }

        $rows = [];
        $lineNum = 0;
        while (($line = fgets($fh)) !== false) {
            $trimmed = trim($line);
            if ($trimmed === '') {
                continue;
            }
            $lineNum++;
            if ($afterNo > 0 && $lineNum <= $afterNo) {
                continue;
            }
            $decoded = json_decode($trimmed, true);
            if (is_array($decoded)) {
                $rows[] = $decoded;
            }
        }
        fclose($fh);

        return $rows;
    }

    private function readJobStatus(string $sessionDir, array $jobMeta, int $afterNo = 0): array
    {
        $statusPath = $sessionDir . DIRECTORY_SEPARATOR . 'status.json';
        $status = [
            'status' => ($jobMeta['step'] ?? 'otp') === 'scraping' ? 'running' : 'auth',
            'phase' => 'Menunggu verifikasi...',
            'total_groups' => 0,
            'groups_done' => 0,
            'current_group' => '',
            'total_found' => 0,
            'premium_count' => 0,
            'regular_count' => 0,
            'error' => null,
        ];

        if (File::exists($statusPath)) {
            $decoded = json_decode((string) File::get($statusPath), true);
            if (is_array($decoded)) {
                $status = array_merge($status, $decoded);
            }
        }

        return [
            'job_id' => $jobMeta['job_id'],
            'phone' => $jobMeta['phone'] ?? '',
            'step' => $jobMeta['step'] ?? 'otp',
            'account' => $jobMeta['account'] ?? null,
            'scrape' => $status,
            'rows' => $this->readResults($sessionDir, $afterNo),
        ];
    }

    private function archiveBaseDir(): string
    {
        return storage_path('app/extractor_archives');
    }

    private function resolveArchiveFilePath(string $filename): ?string
    {
        $clean = basename(trim($filename));
        if ($clean === '' || !preg_match('/^[a-zA-Z0-9._-]+\.txt$/', $clean)) {
            return null;
        }
        $base = $this->archiveBaseDir();
        $full = $base . DIRECTORY_SEPARATOR . $clean;
        if (!File::isFile($full)) {
            return null;
        }
        $realBase = realpath($base);
        $realFull = realpath($full);
        if (!$realBase || !$realFull || !str_starts_with($realFull, $realBase . DIRECTORY_SEPARATOR)) {
            return null;
        }
        return $realFull;
    }

    private function countArchiveDataRows(string $fullPath): int
    {
        $count = 0;
        $fh = @fopen($fullPath, 'r');
        if (!$fh) {
            return 0;
        }
        $first = true;
        while (($line = fgets($fh)) !== false) {
            $trimmed = trim($line);
            if ($trimmed === '') {
                continue;
            }
            if ($first && str_starts_with($trimmed, "No\t")) {
                $first = false;
                continue;
            }
            $first = false;
            $count++;
        }
        fclose($fh);
        return $count;
    }

    private function parseArchiveMeta(string $fullPath): array
    {
        $name = basename($fullPath);
        $mtime = @filemtime($fullPath) ?: time();
        $size = @filesize($fullPath) ?: 0;
        $username = '-';
        $countryCode = '-';
        $capturedAt = date('Y-m-d H:i:s', $mtime);

        if (preg_match('/^v3rnet_extract_(.+)_(\d{8})_(\d{6})_(\d+)\.txt$/', $name, $m)) {
            $username = $m[1];
            $dt = \DateTimeImmutable::createFromFormat('YmdHis', $m[2] . $m[3]);
            if ($dt) {
                $capturedAt = $dt->format('Y-m-d H:i:s');
            }
            $countryCode = $m[4];
        } elseif (preg_match('/^v3rnet_extract_([^_]+)_/', $name, $m)) {
            $username = $m[1];
        }

        return [
            'filename' => $name,
            'username' => $username,
            'country_code' => $countryCode,
            'captured_at' => $capturedAt,
            'mtime' => $mtime,
            'size_bytes' => $size,
            'row_count' => $this->countArchiveDataRows($fullPath),
        ];
    }

    private function listAllArchiveFilesMeta(): array
    {
        $dir = $this->archiveBaseDir();
        $files = [];
        if (File::isDirectory($dir)) {
            foreach (glob($dir . DIRECTORY_SEPARATOR . '*.txt') ?: [] as $path) {
                if (is_file($path)) {
                    $files[] = $this->parseArchiveMeta($path);
                }
            }
        }

        usort($files, fn (array $a, array $b): int => $b['mtime'] <=> $a['mtime']);

        return $files;
    }

    private function buildPrefixTrackerLookup(): array
    {
        $map = [];
        $minLen = 99;
        $maxLen = 0;

        try {
            $latestDate = (string) (PrefixTrackerEntry::query()->max('tracked_date') ?? '');
            if ($latestDate === '') {
                return ['map' => [], 'min_len' => 3, 'max_len' => 0, 'latest_date' => ''];
            }

            $cutoffDate = date('Y-m-d', strtotime($latestDate . ' -14 days'));
            $entries = PrefixTrackerEntry::query()
                ->where('tracked_date', '>=', $cutoffDate)
                ->select([
                    'tracked_date',
                    'service',
                    'prefix_range',
                    'digits_prefix',
                    'country',
                    'iso',
                    'operator',
                    'total_hits',
                    'is_currently_active',
                    'last_detected_at',
                ])
                ->get();

            foreach ($entries as $e) {
                $digits = preg_replace('/\D+/', '', (string) $e->digits_prefix) ?? '';
                if ($digits === '') {
                    $digits = preg_replace('/\D+/', '', (string) $e->prefix_range) ?? '';
                }
                $len = strlen($digits);
                if ($len < 3) {
                    continue;
                }
                if ($len < $minLen) {
                    $minLen = $len;
                }
                if ($len > $maxLen) {
                    $maxLen = $len;
                }

                $svc = strtoupper(trim((string) $e->service));
                $hits = (int) $e->total_hits;
                $isLatestDay = ((string) $e->tracked_date) === $latestDate;
                $isLive = $isLatestDay && (bool) $e->is_currently_active;
                $lastDet = (string) ($e->last_detected_at ?? '');

                if (!isset($map[$digits])) {
                    $map[$digits] = [
                        'prefix' => '+' . $digits,
                        'digits' => $digits,
                        'has_telegram' => $svc === 'TELEGRAM',
                        'is_live' => $isLive,
                        'telegram_hits' => $svc === 'TELEGRAM' ? $hits : 0,
                        'total_hits' => $hits,
                        'country' => (string) ($e->country ?: 'Unknown'),
                        'iso' => (string) ($e->iso ?: 'UN'),
                        'operator' => (string) ($e->operator ?: '-'),
                        'services_map' => [$svc => ($svc === 'TELEGRAM' ? 1000000 + $hits : $hits)],
                        'last_detected_at' => $lastDet,
                    ];
                } else {
                    if ($svc === 'TELEGRAM') {
                        $map[$digits]['has_telegram'] = true;
                        $map[$digits]['telegram_hits'] += $hits;
                    }
                    if ($isLive) {
                        $map[$digits]['is_live'] = true;
                    }
                    $map[$digits]['total_hits'] += $hits;
                    $prevScore = $map[$digits]['services_map'][$svc] ?? 0;
                    $map[$digits]['services_map'][$svc] = $prevScore + ($svc === 'TELEGRAM' ? 1000000 + $hits : $hits);
                    if ($lastDet !== '' && strcmp($lastDet, $map[$digits]['last_detected_at']) > 0) {
                        $map[$digits]['last_detected_at'] = $lastDet;
                    }
                    if (($map[$digits]['country'] === 'Unknown' || $map[$digits]['country'] === '') && !empty($e->country)) {
                        $map[$digits]['country'] = (string) $e->country;
                        $map[$digits]['iso'] = (string) ($e->iso ?: 'UN');
                    }
                }
            }

            foreach ($map as $k => $item) {
                arsort($item['services_map']);
                $item['services'] = array_slice(array_keys($item['services_map']), 0, 4);
                unset($item['services_map']);
                $map[$k] = $item;
            }
        } catch (\Throwable $err) {
            Log::warning('Extractor archive prefix tracker lookup warning: ' . $err->getMessage());
        }

        return [
            'map' => $map,
            'min_len' => $minLen <= $maxLen ? $minLen : 3,
            'max_len' => $maxLen,
        ];
    }

    private function matchPhoneToPrefixTracker(string $phoneDigits, array $lookup): ?array
    {
        if ($phoneDigits === '' || empty($lookup['map']) || $lookup['max_len'] < 3) {
            return null;
        }

        $map = $lookup['map'];
        $startLen = min((int) $lookup['max_len'], strlen($phoneDigits));
        $minLen = max(3, (int) $lookup['min_len']);

        $firstAnyMatch = null;
        for ($len = $startLen; $len >= $minLen; $len--) {
            $cand = substr($phoneDigits, 0, $len);
            if (isset($map[$cand])) {
                if ($map[$cand]['has_telegram']) {
                    return $map[$cand];
                }
                if ($firstAnyMatch === null) {
                    $firstAnyMatch = $map[$cand];
                }
            }
        }

        return $firstAnyMatch;
    }

    private function buildGachaHistoryLookup(array $uniquePhoneDigits): array
    {
        $result = [];
        if (empty($uniquePhoneDigits)) {
            return $result;
        }

        try {
            foreach (array_chunk($uniquePhoneDigits, 350) as $chunk) {
                $candidates = [];
                foreach ($chunk as $d) {
                    $candidates[] = $d;
                    $candidates[] = '+' . $d;
                }

                $numRows = UserNumber::query()
                    ->leftJoin('users', 'users.id', '=', 'user_numbers.user_id')
                    ->whereIn('user_numbers.number', $candidates)
                    ->select([
                        'user_numbers.number',
                        'user_numbers.status',
                        'user_numbers.requested_at',
                        'user_numbers.created_at',
                        'users.username as req_username',
                        'users.name as req_name',
                    ])
                    ->get();

                foreach ($numRows as $nr) {
                    $d = preg_replace('/\D+/', '', (string) $nr->number) ?? '';
                    if ($d === '') {
                        continue;
                    }
                    if (!isset($result[$d])) {
                        $result[$d] = [
                            'status' => 'tried',
                            'count' => 0,
                            'success_count' => 0,
                            'pending_count' => 0,
                            'last_at' => null,
                            'last_user' => null,
                        ];
                    }
                    $result[$d]['count']++;
                    $st = strtolower((string) $nr->status);
                    if ($st === 'success') {
                        $result[$d]['success_count']++;
                    } elseif ($st === 'pending') {
                        $result[$d]['pending_count']++;
                    }

                    $tsStr = $nr->requested_at
                        ? $nr->requested_at->format('Y-m-d H:i')
                        : ($nr->created_at ? $nr->created_at->format('Y-m-d H:i') : null);
                    $who = trim((string) ($nr->req_username ?: $nr->req_name ?: ''));

                    if ($tsStr !== null && ($result[$d]['last_at'] === null || strcmp($tsStr, $result[$d]['last_at']) >= 0)) {
                        $result[$d]['last_at'] = $tsStr;
                        if ($who !== '') {
                            $result[$d]['last_user'] = $who;
                        }
                    }
                }

                $otpRows = UserOtp::query()
                    ->whereIn('number', $candidates)
                    ->select(['number', 'otp_created_at'])
                    ->get();

                foreach ($otpRows as $or) {
                    $d = preg_replace('/\D+/', '', (string) $or->number) ?? '';
                    if ($d === '') {
                        continue;
                    }
                    if (!isset($result[$d])) {
                        $result[$d] = [
                            'status' => 'success',
                            'count' => 1,
                            'success_count' => 1,
                            'pending_count' => 0,
                            'last_at' => $or->otp_created_at ? substr((string) $or->otp_created_at, 0, 16) : null,
                            'last_user' => null,
                        ];
                    } else {
                        if ($result[$d]['success_count'] === 0) {
                            $result[$d]['success_count'] = 1;
                        }
                    }
                }
            }

            foreach ($result as $d => $info) {
                if ($info['success_count'] > 0) {
                    $info['status'] = 'success';
                } elseif ($info['pending_count'] > 0) {
                    $info['status'] = 'pending';
                } else {
                    $info['status'] = 'tried';
                }
                $result[$d] = $info;
            }
        } catch (\Throwable $err) {
            Log::warning('Extractor archive gacha lookup warning: ' . $err->getMessage());
        }

        return $result;
    }

    private function readRawRowsFromArchiveFile(string $fullPath, array $fileMeta): array
    {
        $rows = [];
        $fh = @fopen($fullPath, 'r');
        if (!$fh) {
            return $rows;
        }

        $isFirst = true;
        while (($line = fgets($fh)) !== false) {
            $trimmed = rtrim($line, "\r\n");
            if (trim($trimmed) === '') {
                continue;
            }
            if ($isFirst && str_starts_with($trimmed, "No\t")) {
                $isFirst = false;
                continue;
            }
            $isFirst = false;
            $cols = explode("\t", $trimmed);
            $isPremium = strtoupper(trim((string) ($cols[5] ?? 'NO'))) === 'YES';
            $uname = trim((string) ($cols[3] ?? '-'));
            $uid = preg_replace('/\s+/', '', trim((string) ($cols[1] ?? '-'))) ?: '-';
            $phone = trim((string) ($cols[2] ?? '-')) ?: '-';
            $phoneDigits = preg_replace('/\D+/', '', $phone) ?? '';
            $isNumericId = $uid !== '-' && ctype_digit($uid);

            $rows[] = [
                'no' => (int) ($cols[0] ?? (count($rows) + 1)),
                'user_id' => $uid,
                'id_digits' => $isNumericId ? strlen($uid) : 0,
                'id_first_digit' => $isNumericId ? (int) $uid[0] : 0,
                'phone' => $phone,
                'phone_digits' => $phoneDigits,
                'contact_country_code' => $phoneDigits !== '' ? $this->resolvePhoneCountryCode('+' . $phoneDigits) : '-',
                'username' => ($uname !== '' && $uname !== '-' && !str_starts_with($uname, '@')) ? '@' . $uname : ($uname ?: '-'),
                'last_seen' => trim((string) ($cols[4] ?? 'Long time ago')) ?: 'Long time ago',
                'is_premium' => $isPremium,
                'mutual_status' => trim((string) ($cols[6] ?? 'NON-MUTUAL')) ?: 'NON-MUTUAL',
                'name' => trim((string) ($cols[7] ?? '-')) ?: '-',
                'source_file' => $fileMeta['filename'],
                'source_user' => $fileMeta['username'],
                'source_captured_at' => $fileMeta['captured_at'],
            ];
        }
        fclose($fh);

        return $rows;
    }

    public function archivesIndex(Request $request): Response
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        return Inertia::render('Extractor/Archives', [
            'files' => $this->listAllArchiveFilesMeta(),
        ]);
    }

    public function archivesFilesApi(Request $request): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        return response()->json([
            'ok' => true,
            'files' => $this->listAllArchiveFilesMeta(),
        ]);
    }

    public function archiveView(Request $request): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        $fileQuery = trim((string) $request->query('file', ''));
        $isAllLatest = $fileQuery === '__ALL_LATEST__';

        $rows = [];
        $meta = null;

        if ($isAllLatest) {
            $allFiles = $this->listAllArchiveFilesMeta();
            $seenKeys = [];
            $maxCombinedRows = 20000;
            $totalSize = 0;

            foreach ($allFiles as $fMeta) {
                $totalSize += (int) $fMeta['size_bytes'];
                $full = $this->resolveArchiveFilePath((string) $fMeta['filename']);
                if (!$full) {
                    continue;
                }
                foreach ($this->readRawRowsFromArchiveFile($full, $fMeta) as $r) {
                    $dedupKey = $r['phone_digits'] !== ''
                        ? 'p:' . $r['phone_digits']
                        : ($r['user_id'] !== '-' ? 'u:' . $r['user_id'] : 'r:' . $fMeta['filename'] . ':' . $r['no']);
                    if (isset($seenKeys[$dedupKey])) {
                        continue;
                    }
                    $seenKeys[$dedupKey] = true;
                    $r['no'] = count($rows) + 1;
                    $rows[] = $r;
                    if (count($rows) >= $maxCombinedRows) {
                        break 2;
                    }
                }
            }

            $meta = [
                'filename' => '__ALL_LATEST__',
                'username' => 'SEMUA USER (' . count($allFiles) . ' file)',
                'country_code' => 'ALL',
                'captured_at' => $allFiles[0]['captured_at'] ?? date('Y-m-d H:i:s'),
                'mtime' => $allFiles[0]['mtime'] ?? time(),
                'size_bytes' => $totalSize,
                'row_count' => count($rows),
            ];
        } else {
            $fullPath = $this->resolveArchiveFilePath($fileQuery);
            if (!$fullPath) {
                return response()->json([
                    'ok' => false,
                    'message' => 'File arsip tidak ditemukan.',
                ], 404);
            }
            $meta = $this->parseArchiveMeta($fullPath);
            $rows = $this->readRawRowsFromArchiveFile($fullPath, $meta);
        }

        $trackerLookup = $this->buildPrefixTrackerLookup();
        $uniquePhonesMap = [];
        foreach ($rows as $r) {
            if ($r['phone_digits'] !== '') {
                $uniquePhonesMap[$r['phone_digits']] = true;
            }
        }
        $gachaLookup = $this->buildGachaHistoryLookup(array_keys($uniquePhonesMap));

        $premiumCount = 0;
        $freshCount = 0;
        $gachaTriedCount = 0;
        $gachaSuccessCount = 0;
        $trackerTgMatchCount = 0;
        $trackerAnyMatchCount = 0;
        $matchedPrefixesAgg = [];

        foreach ($rows as &$r) {
            if ($r['is_premium']) {
                $premiumCount++;
            }

            $pd = $r['phone_digits'];
            $tMatch = $pd !== '' ? $this->matchPhoneToPrefixTracker($pd, $trackerLookup) : null;
            $r['tracker_match'] = $tMatch;

            if ($tMatch !== null) {
                $trackerAnyMatchCount++;
                if ($tMatch['has_telegram']) {
                    $trackerTgMatchCount++;
                }
                $pKey = $tMatch['digits'];
                if (!isset($matchedPrefixesAgg[$pKey])) {
                    $matchedPrefixesAgg[$pKey] = [
                        'prefix' => $tMatch['prefix'],
                        'digits' => $tMatch['digits'],
                        'match_count' => 0,
                        'has_telegram' => (bool) $tMatch['has_telegram'],
                        'is_live' => (bool) $tMatch['is_live'],
                        'telegram_hits' => (int) $tMatch['telegram_hits'],
                        'total_hits' => (int) $tMatch['total_hits'],
                        'country' => (string) $tMatch['country'],
                        'operator' => (string) $tMatch['operator'],
                        'services' => $tMatch['services'],
                    ];
                }
                $matchedPrefixesAgg[$pKey]['match_count']++;
            }

            $gInfo = ($pd !== '' && isset($gachaLookup[$pd]))
                ? $gachaLookup[$pd]
                : [
                    'status' => 'never',
                    'count' => 0,
                    'success_count' => 0,
                    'pending_count' => 0,
                    'last_at' => null,
                    'last_user' => null,
                ];
            $r['gacha'] = $gInfo;

            if ($gInfo['status'] === 'never') {
                $freshCount++;
            } else {
                $gachaTriedCount++;
                if ($gInfo['status'] === 'success') {
                    $gachaSuccessCount++;
                }
            }
        }
        unset($r);

        $matchedPrefixes = array_values($matchedPrefixesAgg);
        usort($matchedPrefixes, function (array $a, array $b): int {
            if ($a['has_telegram'] !== $b['has_telegram']) {
                return $b['has_telegram'] <=> $a['has_telegram'];
            }
            if ($a['is_live'] !== $b['is_live']) {
                return $b['is_live'] <=> $a['is_live'];
            }
            if ($a['match_count'] !== $b['match_count']) {
                return $b['match_count'] <=> $a['match_count'];
            }
            return $b['telegram_hits'] <=> $a['telegram_hits'];
        });

        return response()->json([
            'ok' => true,
            'meta' => $meta,
            'total' => count($rows),
            'premium_count' => $premiumCount,
            'regular_count' => count($rows) - $premiumCount,
            'fresh_count' => $freshCount,
            'gacha_tried_count' => $gachaTriedCount,
            'gacha_success_count' => $gachaSuccessCount,
            'tracker_tg_match_count' => $trackerTgMatchCount,
            'tracker_any_match_count' => $trackerAnyMatchCount,
            'matched_prefixes' => $matchedPrefixes,
            'rows' => $rows,
        ]);
    }

    public function archiveDownload(Request $request): StreamedResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        $fullPath = $this->resolveArchiveFilePath((string) $request->query('file', ''));
        abort_if(!$fullPath, 404, 'File arsip tidak ditemukan.');

        $filename = basename($fullPath);
        return response()->streamDownload(function () use ($fullPath): void {
            $fh = @fopen($fullPath, 'rb');
            if ($fh) {
                while (!feof($fh)) {
                    echo fread($fh, 8192);
                }
                fclose($fh);
            }
        }, $filename, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Cache-Control' => 'no-store, no-cache',
        ]);
    }

    public function archiveDelete(Request $request): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        $fullPath = $this->resolveArchiveFilePath((string) $request->input('file', $request->query('file', '')));
        if (!$fullPath) {
            return response()->json([
                'ok' => false,
                'message' => 'File arsip tidak ditemukan.',
            ], 404);
        }

        @unlink($fullPath);

        return response()->json([
            'ok' => true,
            'message' => 'File arsip berhasil dihapus.',
        ]);
    }
}
