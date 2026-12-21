<?php

namespace App\Http\Controllers;

use App\Models\PrefixTrackerEntry;
use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Support\GachaProbeLedger;
use App\Support\RealtimeBridge;
use App\Support\UserTimezone;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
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

    private function decodeScriptJson(string $rawOutput): ?array
    {
        $trimmed = trim($rawOutput);
        if ($trimmed === '') {
            return null;
        }
        $direct = json_decode($trimmed, true);
        if (is_array($direct)) {
            return $direct;
        }

        // Fallback: if Python/Telethon wrote any stray warning lines to stdout before the JSON result
        $lines = preg_split('/\r\n|\r|\n/', $trimmed) ?: [];
        for ($i = count($lines) - 1; $i >= 0; $i--) {
            $line = trim($lines[$i]);
            if ($line === '' || ($line[0] ?? '') !== '{') {
                continue;
            }
            $decoded = json_decode($line, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }

        return null;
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

        try {
            $result = Process::timeout(25)->run([
                $this->pythonBin(),
                $this->scriptPath(),
                'send-code',
                '--session-dir',
                $sessionDir,
                '--phone',
                '+' . $digits,
            ]);
        } catch (\Throwable $e) {
            Log::error('V3RNET Extractor sendCode exception/timeout', [
                'user_id' => $userId,
                'error' => $e->getMessage(),
            ]);
            $this->terminateAndDeleteSessionDir($sessionDir);
            return response()->json([
                'ok' => false,
                'message' => 'Koneksi ke server Telegram timeout saat meminta OTP. Silakan coba kirim ulang.',
            ], 504);
        }

        $json = $this->decodeScriptJson($result->output());
        if (!is_array($json)) {
            Log::error('V3RNET Extractor sendCode failure', [
                'user_id' => $userId,
                'exit_code' => $result->exitCode(),
                'stdout' => mb_substr(trim($result->output()), 0, 500),
                'stderr' => mb_substr(trim($result->errorOutput()), 0, 500),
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

        try {
            $result = Process::timeout(25)
                ->input($stdinPayload ?: '{}')
                ->run([
                    $this->pythonBin(),
                    $this->scriptPath(),
                    'verify',
                    '--session-dir',
                    $sessionDir,
                    '--stdin-json',
                ]);
        } catch (\Throwable $e) {
            Log::error('V3RNET Extractor verify exception/timeout', [
                'user_id' => $userId,
                'error' => $e->getMessage(),
            ]);
            return response()->json([
                'ok' => false,
                'message' => 'Koneksi ke server Telegram timeout saat verifikasi OTP. Silakan coba lagi.',
            ], 504);
        }

        $json = $this->decodeScriptJson($result->output());
        if (!is_array($json)) {
            Log::error('V3RNET Extractor verify failure', [
                'user_id' => $userId,
                'exit_code' => $result->exitCode(),
                'stdout' => mb_substr(trim($result->output()), 0, 500),
                'stderr' => mb_substr(trim($result->errorOutput()), 0, 500),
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
            if ($request->hasSession()) {
                $request->session()->save();
            }
            return response()->json([
                'ok' => true,
                'active' => false,
                'job' => null,
            ]);
        }

        $sessionDir = $this->resolveSessionDir((string) $job['job_id'], $userId);
        if (!$sessionDir || !File::isDirectory($sessionDir)) {
            $request->session()->forget('extractor_job');
            $request->session()->save();
            return response()->json([
                'ok' => true,
                'active' => false,
                'job' => null,
            ]);
        }

        if ($request->hasSession()) {
            $request->session()->save();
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

    private function resolvePhoneCountryCodeFromDigits(string $digits): string
    {
        if ($digits === '') {
            return '0';
        }

        static $map3 = [
            '211'=>1,'212'=>1,'213'=>1,'216'=>1,'218'=>1,'220'=>1,'221'=>1,'222'=>1,'223'=>1,'224'=>1,'225'=>1,'226'=>1,'227'=>1,'228'=>1,'229'=>1,
            '230'=>1,'231'=>1,'232'=>1,'233'=>1,'234'=>1,'235'=>1,'236'=>1,'237'=>1,'238'=>1,'239'=>1,'240'=>1,'241'=>1,'242'=>1,'243'=>1,'244'=>1,
            '245'=>1,'246'=>1,'248'=>1,'249'=>1,'250'=>1,'251'=>1,'252'=>1,'253'=>1,'254'=>1,'255'=>1,'256'=>1,'257'=>1,'258'=>1,'260'=>1,'261'=>1,
            '262'=>1,'263'=>1,'264'=>1,'265'=>1,'266'=>1,'267'=>1,'268'=>1,'269'=>1,'290'=>1,'291'=>1,'297'=>1,'298'=>1,'299'=>1,
            '350'=>1,'351'=>1,'352'=>1,'353'=>1,'354'=>1,'355'=>1,'356'=>1,'357'=>1,'358'=>1,'359'=>1,'370'=>1,'371'=>1,'372'=>1,'373'=>1,'374'=>1,
            '375'=>1,'376'=>1,'377'=>1,'378'=>1,'380'=>1,'381'=>1,'382'=>1,'383'=>1,'385'=>1,'386'=>1,'387'=>1,'389'=>1,
            '420'=>1,'421'=>1,'423'=>1,'500'=>1,'501'=>1,'502'=>1,'503'=>1,'504'=>1,'505'=>1,'506'=>1,'507'=>1,'508'=>1,'509'=>1,
            '590'=>1,'591'=>1,'592'=>1,'593'=>1,'594'=>1,'595'=>1,'596'=>1,'597'=>1,'598'=>1,'599'=>1,
            '670'=>1,'672'=>1,'673'=>1,'674'=>1,'675'=>1,'676'=>1,'677'=>1,'678'=>1,'679'=>1,'680'=>1,'681'=>1,'682'=>1,'683'=>1,'685'=>1,'686'=>1,
            '687'=>1,'688'=>1,'689'=>1,'690'=>1,'691'=>1,'692'=>1,'850'=>1,'852'=>1,'853'=>1,'855'=>1,'856'=>1,'880'=>1,'886'=>1,
            '960'=>1,'961'=>1,'962'=>1,'963'=>1,'964'=>1,'965'=>1,'966'=>1,'967'=>1,'968'=>1,'970'=>1,'971'=>1,'972'=>1,'973'=>1,'974'=>1,'975'=>1,
            '976'=>1,'977'=>1,'992'=>1,'993'=>1,'994'=>1,'995'=>1,'996'=>1,'998'=>1,
        ];
        static $map2 = [
            '20'=>1,'27'=>1,'30'=>1,'31'=>1,'32'=>1,'33'=>1,'34'=>1,'36'=>1,'39'=>1,'40'=>1,'41'=>1,'43'=>1,'44'=>1,'45'=>1,'46'=>1,'47'=>1,'48'=>1,'49'=>1,
            '51'=>1,'52'=>1,'53'=>1,'54'=>1,'55'=>1,'56'=>1,'57'=>1,'58'=>1,'60'=>1,'61'=>1,'62'=>1,'63'=>1,'64'=>1,'65'=>1,'66'=>1,'81'=>1,'82'=>1,'84'=>1,
            '86'=>1,'90'=>1,'91'=>1,'92'=>1,'93'=>1,'94'=>1,'95'=>1,'98'=>1,
        ];

        $p3 = substr($digits, 0, 3);
        if (isset($map3[$p3])) {
            return $p3;
        }
        $p2 = substr($digits, 0, 2);
        if (isset($map2[$p2])) {
            return $p2;
        }
        $p1 = $digits[0];
        if ($p1 === '1' || $p1 === '7') {
            return $p1;
        }
        return $p3;
    }

    private function resolvePhoneCountryCode(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        return $this->resolvePhoneCountryCodeFromDigits($digits);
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
        $capturedTs = $mtime;
        $capturedAt = date('Y-m-d H:i:s', $mtime);

        if (preg_match('/^v3rnet_extract_(.+)_(\d{8})_(\d{6})_(\d+)\.txt$/', $name, $m)) {
            $username = $m[1];
            $dt = \DateTimeImmutable::createFromFormat('YmdHis', $m[2] . $m[3]);
            if ($dt) {
                $capturedAt = $dt->format('Y-m-d H:i:s');
                $capturedTs = $dt->getTimestamp();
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
            'captured_date' => substr($capturedAt, 0, 10),
            'captured_ts' => $capturedTs,
            'mtime' => $mtime,
            'size_bytes' => $size,
            'row_count' => $this->countArchiveDataRows($fullPath),
        ];
    }

    /**
     * Ultra-fast cached metadata listing across 100s of archive files (~1ms after initial index).
     */
    public function listAllArchiveFilesMeta(string $displayTz = UserTimezone::DEFAULT_TZ): array
    {
        $dir = $this->archiveBaseDir();
        if (!File::isDirectory($dir)) {
            return [];
        }

        $tzName = UserTimezone::normalize($displayTz);
        $indexFile = $dir . DIRECTORY_SEPARATOR . '.meta_index_v2.json';
        $cachedIndex = [];
        if (is_file($indexFile)) {
            $decoded = json_decode((string) @file_get_contents($indexFile), true);
            if (is_array($decoded)) {
                $cachedIndex = $decoded;
            }
        }

        $nextIndex = [];
        $files = [];
        $dirty = false;

        foreach (glob($dir . DIRECTORY_SEPARATOR . '*.txt') ?: [] as $path) {
            if (!is_file($path)) {
                continue;
            }
            $name = basename($path);
            $mtime = @filemtime($path) ?: 0;
            $size = @filesize($path) ?: 0;

            if (
                isset($cachedIndex[$name]) &&
                (int) ($cachedIndex[$name]['mtime'] ?? -1) === $mtime &&
                (int) ($cachedIndex[$name]['size_bytes'] ?? -1) === $size
            ) {
                $meta = $cachedIndex[$name];
            } else {
                $meta = $this->parseArchiveMeta($path);
                $dirty = true;
            }

            $nextIndex[$name] = $meta;

            $ts = (int) ($meta['captured_ts'] ?? $meta['mtime'] ?? $mtime);
            $localDt = Carbon::createFromTimestamp($ts, $tzName);
            $meta['captured_date'] = $localDt->format('Y-m-d');
            $meta['captured_at'] = $localDt->format('Y-m-d H:i:s');
            $files[] = $meta;
        }

        if ($dirty || count($nextIndex) !== count($cachedIndex)) {
            @file_put_contents($indexFile, json_encode($nextIndex, JSON_UNESCAPED_SLASHES));
            @chmod($indexFile, 0600);
        }

        usort($files, fn (array $a, array $b): int => ($b['captured_ts'] ?? $b['mtime']) <=> ($a['captured_ts'] ?? $a['mtime']));

        return $files;
    }

    private function buildPrefixTrackerLookup(): array
    {
        return Cache::remember('v3r_ext_pt_lookup_v2', 12, function (): array {
            $map = [];
            $minLen = 99;
            $maxLen = 0;

            try {
                $latestDate = (string) (DB::table('prefix_tracker_entries')->max('tracked_date') ?? '');
                if ($latestDate === '') {
                    return ['map' => [], 'min_len' => 3, 'max_len' => 0];
                }

                $cutoffDate = date('Y-m-d', strtotime($latestDate . ' -14 days'));
                $entries = DB::table('prefix_tracker_entries')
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
        });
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

    /**
     * Single-query cached global Gacha map (~8ms on miss, 0.1ms on cache hit — replaces 100+ chunked WHERE IN queries!).
     * Returns map of phoneDigits => [statusCode(1=tried,2=pending,3=success), count, succCount, pendCount, lastAt, lastUser]
     */
    private function buildGlobalGachaCompactMap(): array
    {
        return Cache::remember('v3r_ext_global_gacha_v2', 8, function (): array {
            $result = [];

            try {
                $numAgg = DB::table('user_numbers')
                    ->leftJoin('users', 'users.id', '=', 'user_numbers.user_id')
                    ->selectRaw("
                        user_numbers.number as raw_num,
                        COUNT(*) as cnt,
                        SUM(CASE WHEN user_numbers.status = 'success' THEN 1 ELSE 0 END) as succ_cnt,
                        SUM(CASE WHEN user_numbers.status = 'pending' THEN 1 ELSE 0 END) as pend_cnt,
                        MAX(COALESCE(user_numbers.requested_at, user_numbers.created_at)) as last_at,
                        MAX(COALESCE(users.username, users.name)) as last_user
                    ")
                    ->groupBy('user_numbers.number')
                    ->get();

                foreach ($numAgg as $nr) {
                    $d = preg_replace('/\D+/', '', (string) $nr->raw_num) ?? '';
                    if ($d === '') {
                        continue;
                    }
                    $cnt = (int) $nr->cnt;
                    $succ = (int) $nr->succ_cnt;
                    $pend = (int) $nr->pend_cnt;
                    $lastAt = $nr->last_at ? substr((string) $nr->last_at, 0, 16) : null;
                    $who = trim((string) ($nr->last_user ?? '')) ?: null;

                    if (!isset($result[$d])) {
                        $result[$d] = [1, $cnt, $succ, $pend, $lastAt, $who];
                    } else {
                        $result[$d][1] += $cnt;
                        $result[$d][2] += $succ;
                        $result[$d][3] += $pend;
                        if ($lastAt !== null && ($result[$d][4] === null || strcmp($lastAt, $result[$d][4]) >= 0)) {
                            $result[$d][4] = $lastAt;
                            if ($who !== null) {
                                $result[$d][5] = $who;
                            }
                        }
                    }
                }

                $otpAgg = DB::table('user_otps')
                    ->selectRaw('number as raw_num, COUNT(*) as cnt, MAX(otp_created_at) as last_at')
                    ->groupBy('number')
                    ->get();

                foreach ($otpAgg as $or) {
                    $d = preg_replace('/\D+/', '', (string) $or->raw_num) ?? '';
                    if ($d === '') {
                        continue;
                    }
                    $lastAt = $or->last_at ? substr((string) $or->last_at, 0, 16) : null;
                    if (!isset($result[$d])) {
                        $result[$d] = [3, 1, max(1, (int) $or->cnt), 0, $lastAt, null];
                    } elseif ($result[$d][2] === 0) {
                        $result[$d][2] = max(1, (int) $or->cnt);
                    }
                }

                foreach ($result as $d => $tuple) {
                    if ($tuple[2] > 0) {
                        $tuple[0] = 3; // success
                    } elseif ($tuple[3] > 0) {
                        $tuple[0] = 2; // pending
                    } else {
                        $tuple[0] = 1; // tried
                    }
                    $result[$d] = $tuple;
                }

                // Backfill historical exact-phone range_used requests where wildcard substituted another number
                $exactRanges = DB::table('user_numbers')
                    ->leftJoin('users', 'users.id', '=', 'user_numbers.user_id')
                    ->whereRaw("user_numbers.range_used NOT LIKE '%X%' AND user_numbers.range_used NOT LIKE '%x%' AND LENGTH(user_numbers.range_used) >= 8")
                    ->selectRaw("
                        user_numbers.range_used as raw_range,
                        COUNT(*) as cnt,
                        MAX(COALESCE(user_numbers.requested_at, user_numbers.created_at)) as last_at,
                        MAX(COALESCE(users.username, users.name)) as last_user
                    ")
                    ->groupBy('user_numbers.range_used')
                    ->get();

                foreach ($exactRanges as $er) {
                    $d = preg_replace('/\D+/', '', (string) $er->raw_range) ?? '';
                    if (strlen($d) < 8 || isset($result[$d])) {
                        continue;
                    }
                    $lastAt = $er->last_at ? substr((string) $er->last_at, 0, 16) : null;
                    $who = trim((string) ($er->last_user ?? '')) ?: null;
                    $result[$d] = [4, max(1, (int) $er->cnt), 0, 0, $lastAt, $who, 'out_of_stock'];
                }

                // Merge failed Gacha probes (Invalid Range / Out of stock / Route Unavailable) so they NEVER stay FRESH!
                $probes = GachaProbeLedger::readAllMap();
                foreach ($probes as $d => $probe) {
                    if (! isset($result[$d])) {
                        $result[$d] = [
                            4, // 4 = invalid / out_of_stock (tried & rejected by upstream)
                            max(1, (int) $probe['cnt']),
                            0,
                            0,
                            $probe['last_at'],
                            $probe['last_user'],
                            $probe['result'],
                        ];
                    } else {
                        $result[$d][1] = max((int) $result[$d][1], (int) $probe['cnt']);
                    }
                }
            } catch (\Throwable $err) {
                Log::warning('Extractor archive fast gacha map warning: ' . $err->getMessage());
            }

            return $result;
        });
    }

    /**
     * Reads pre-parsed compact tuples for a single .txt archive file (cached on disk by mtime+size so 138 files load in ~25ms).
     * Each tuple: [0:uid, 1:phone, 2:phoneDigits, 3:cc, 4:uname, 5:lastSeen, 6:flags(bit0=prem,bit1=mutual), 7:name]
     */
    private function readCachedTuplesFromArchiveFile(string $fullPath, array $fileMeta): array
    {
        $cacheDir = $this->archiveBaseDir() . DIRECTORY_SEPARATOR . '.parsed_v1';
        $hash = substr(md5($fileMeta['filename']), 0, 16);
        $mtime = (int) ($fileMeta['mtime'] ?? 0);
        $size = (int) ($fileMeta['size_bytes'] ?? 0);
        $cacheFile = $cacheDir . DIRECTORY_SEPARATOR . "{$hash}_{$mtime}_{$size}.json";

        if (is_file($cacheFile)) {
            $cached = json_decode((string) @file_get_contents($cacheFile), true);
            if (is_array($cached)) {
                return $cached;
            }
        }

        $fh = @fopen($fullPath, 'r');
        if (!$fh) {
            return [];
        }

        $tuples = [];
        $isFirst = true;
        while (($line = fgets($fh)) !== false) {
            $trimmed = rtrim($line, "\r\n");
            if ($trimmed === '' || trim($trimmed) === '') {
                continue;
            }
            if ($isFirst && str_starts_with($trimmed, "No\t")) {
                $isFirst = false;
                continue;
            }
            $isFirst = false;

            $cols = explode("\t", $trimmed);
            $uidRaw = trim((string) ($cols[1] ?? '-'));
            $uid = $uidRaw !== '' ? str_replace(' ', '', $uidRaw) : '-';

            $phone = trim((string) ($cols[2] ?? '-')) ?: '-';
            // Fast digit strip without PCRE engine overhead
            $phoneDigits = '';
            $pLen = strlen($phone);
            for ($i = 0; $i < $pLen; $i++) {
                $ch = $phone[$i];
                if ($ch >= '0' && $ch <= '9') {
                    $phoneDigits .= $ch;
                }
            }
            $cc = $phoneDigits !== '' ? $this->resolvePhoneCountryCodeFromDigits($phoneDigits) : '-';

            $unameRaw = trim((string) ($cols[3] ?? '-'));
            $uname = ($unameRaw !== '' && $unameRaw !== '-')
                ? ($unameRaw[0] === '@' ? $unameRaw : '@' . $unameRaw)
                : '-';

            $lastSeen = trim((string) ($cols[4] ?? 'Long time ago')) ?: 'Long time ago';
            $isPrem = strtoupper(trim((string) ($cols[5] ?? 'NO'))) === 'YES';
            $isMutual = strtoupper(trim((string) ($cols[6] ?? 'NON-MUTUAL'))) === 'MUTUAL';
            $flags = ($isPrem ? 1 : 0) | ($isMutual ? 2 : 0);
            $name = trim((string) ($cols[7] ?? '-')) ?: '-';

            $tuples[] = [$uid, $phone, $phoneDigits, $cc, $uname, $lastSeen, $flags, $name];
        }
        fclose($fh);

        try {
            if (!is_dir($cacheDir)) {
                @mkdir($cacheDir, 0700, true);
            }
            foreach (glob($cacheDir . DIRECTORY_SEPARATOR . "{$hash}_*.json") ?: [] as $stale) {
                @unlink($stale);
            }
            @file_put_contents($cacheFile, json_encode($tuples, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            @chmod($cacheFile, 0600);
        } catch (\Throwable) {
        }

        return $tuples;
    }

    public function archivesIndex(Request $request): Response
    {
        abort_unless((bool) $request->user()?->is_admin, 403);
        $displayTz = UserTimezone::resolveFromRequest($request);

        return Inertia::render('Extractor/Archives', [
            'files' => $this->listAllArchiveFilesMeta($displayTz),
            'tz_meta' => UserTimezone::meta($displayTz),
            'today_local' => Carbon::now($displayTz)->format('Y-m-d'),
        ]);
    }

    public function getArchiveLookupMaps(): array
    {
        return [
            'tracker' => $this->buildPrefixTrackerLookup(),
            'gacha' => $this->buildGlobalGachaCompactMap(),
        ];
    }

    public function archivesFilesApi(Request $request): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);
        $displayTz = UserTimezone::resolveFromRequest($request);
        if ($request->hasSession()) {
            $request->session()->save();
        }

        return response()->json([
            'ok' => true,
            'files' => $this->listAllArchiveFilesMeta($displayTz),
            'tz_meta' => UserTimezone::meta($displayTz),
            'today_local' => Carbon::now($displayTz)->format('Y-m-d'),
        ]);
    }

    public function archiveView(Request $request): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);
        if ($request->hasSession()) {
            $request->session()->save();
        }
        @ini_set('memory_limit', '512M');

        $displayTz = UserTimezone::resolveFromRequest($request);
        $fileQuery = trim((string) $request->query('file', ''));
        $isAllLatest = $fileQuery === '__ALL_LATEST__';

        $dateFrom = trim((string) $request->query('date_from', ''));
        $dateTo = trim((string) $request->query('date_to', ''));
        $folderUser = trim((string) $request->query('folder_user', ''));
        if ($dateFrom !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom)) {
            $dateFrom = '';
        }
        if ($dateTo !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo)) {
            $dateTo = '';
        }

        $trackerLookup = $this->buildPrefixTrackerLookup();
        $gachaLookup = $this->buildGlobalGachaCompactMap();

        $sourcesDict = [];
        $rowsCompact = [];
        $meta = null;

        $premiumCount = 0;
        $freshCount = 0;
        $gachaTriedCount = 0;
        $gachaSuccessCount = 0;
        $trackerTgMatchCount = 0;
        $trackerAnyMatchCount = 0;

        $matchedPrefixesAgg = [];
        $prefixIndexByDigits = [];
        $totalRawRowsScanned = 0;

        $appendTupleRow = function (array $t, int $srcIdx) use (
            &$rowsCompact,
            &$premiumCount,
            &$freshCount,
            &$gachaTriedCount,
            &$gachaSuccessCount,
            &$trackerTgMatchCount,
            &$trackerAnyMatchCount,
            &$matchedPrefixesAgg,
            &$prefixIndexByDigits,
            $trackerLookup,
            $gachaLookup
        ): void {
            // $t = [0:uid, 1:phone, 2:phoneDigits, 3:cc, 4:uname, 5:lastSeen, 6:flags, 7:name]
            $flags = (int) $t[6];
            if (($flags & 1) !== 0) {
                $premiumCount++;
            }

            $pd = (string) $t[2];
            $pIdx = -1;
            $tMatch = $pd !== '' ? $this->matchPhoneToPrefixTracker($pd, $trackerLookup) : null;
            if ($tMatch !== null) {
                $trackerAnyMatchCount++;
                if ($tMatch['has_telegram']) {
                    $trackerTgMatchCount++;
                }
                $pKey = $tMatch['digits'];
                if (!isset($prefixIndexByDigits[$pKey])) {
                    $pIdx = count($matchedPrefixesAgg);
                    $prefixIndexByDigits[$pKey] = $pIdx;
                    $matchedPrefixesAgg[] = [
                        'idx' => $pIdx,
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
                } else {
                    $pIdx = $prefixIndexByDigits[$pKey];
                }
                $matchedPrefixesAgg[$pIdx]['match_count']++;
            }

            $gCompact = ($pd !== '' && isset($gachaLookup[$pd])) ? $gachaLookup[$pd] : 0;
            if ($gCompact === 0) {
                $freshCount++;
            } else {
                $gachaTriedCount++;
                if ($gCompact[0] === 3) {
                    $gachaSuccessCount++;
                }
            }

            $no = count($rowsCompact) + 1;
            $rowsCompact[] = [
                $no,
                $t[0], // uid
                $t[1], // phone
                $t[4], // uname
                $t[5], // lastSeen
                $flags,
                $t[3], // contact country code
                $t[7], // name
                $srcIdx,
                $pIdx,
                $gCompact,
            ];
        };

        if ($isAllLatest) {
            $allFiles = $this->listAllArchiveFilesMeta($displayTz);
            $matchingFiles = [];
            foreach ($allFiles as $fMeta) {
                $fDate = (string) ($fMeta['captured_date'] ?? substr((string) $fMeta['captured_at'], 0, 10));
                if ($dateFrom !== '' && strcmp($fDate, $dateFrom) < 0) {
                    continue;
                }
                if ($dateTo !== '' && strcmp($fDate, $dateTo) > 0) {
                    continue;
                }
                if ($folderUser !== '' && $folderUser !== 'ALL' && $fMeta['username'] !== $folderUser) {
                    continue;
                }
                $matchingFiles[] = $fMeta;
            }

            $seenKeys = [];
            $totalSize = 0;

            foreach ($matchingFiles as $fMeta) {
                $totalSize += (int) $fMeta['size_bytes'];
                $full = $this->resolveArchiveFilePath((string) $fMeta['filename']);
                if (!$full) {
                    continue;
                }

                $srcIdx = count($sourcesDict);
                $sourcesDict[] = [
                    $fMeta['filename'],
                    $fMeta['username'],
                    $fMeta['captured_at'],
                ];

                $tuples = $this->readCachedTuplesFromArchiveFile($full, $fMeta);
                $totalRawRowsScanned += count($tuples);

                foreach ($tuples as $idx => $t) {
                    $pd = (string) $t[2];
                    $uid = (string) $t[0];
                    $dedupKey = $pd !== ''
                        ? 'p:' . $pd
                        : ($uid !== '-' ? 'u:' . $uid : "r:{$srcIdx}:{$idx}");
                    if (isset($seenKeys[$dedupKey])) {
                        continue;
                    }
                    $seenKeys[$dedupKey] = true;
                    $appendTupleRow($t, $srcIdx);
                }
            }

            $dateRangeLabel = '';
            if ($dateFrom !== '' && $dateTo !== '') {
                $dateRangeLabel = $dateFrom === $dateTo ? " • {$dateFrom}" : " • {$dateFrom} s/d {$dateTo}";
            } elseif ($dateFrom !== '') {
                $dateRangeLabel = " • >= {$dateFrom}";
            } elseif ($dateTo !== '') {
                $dateRangeLabel = " • <= {$dateTo}";
            }

            $userScope = ($folderUser !== '' && $folderUser !== 'ALL') ? $folderUser : 'SEMUA USER';
            $meta = [
                'filename' => '__ALL_LATEST__',
                'username' => "{$userScope} (" . count($matchingFiles) . " file{$dateRangeLabel})",
                'country_code' => 'ALL',
                'captured_at' => $matchingFiles[0]['captured_at'] ?? Carbon::now($displayTz)->format('Y-m-d H:i:s'),
                'captured_date' => $matchingFiles[0]['captured_date'] ?? Carbon::now($displayTz)->format('Y-m-d'),
                'mtime' => $matchingFiles[0]['mtime'] ?? time(),
                'size_bytes' => $totalSize,
                'row_count' => count($rowsCompact),
                'merged_files_count' => count($matchingFiles),
                'raw_rows_scanned' => $totalRawRowsScanned,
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
            $ts = (int) ($meta['captured_ts'] ?? $meta['mtime'] ?? time());
            $localDt = Carbon::createFromTimestamp($ts, UserTimezone::normalize($displayTz));
            $meta['captured_date'] = $localDt->format('Y-m-d');
            $meta['captured_at'] = $localDt->format('Y-m-d H:i:s');

            $sourcesDict[] = [
                $meta['filename'],
                $meta['username'],
                $meta['captured_at'],
            ];

            $tuples = $this->readCachedTuplesFromArchiveFile($fullPath, $meta);
            $totalRawRowsScanned = count($tuples);
            foreach ($tuples as $t) {
                $appendTupleRow($t, 0);
            }
        }

        // Sort matchedPrefixes for display chips while preserving 'idx' reference used by rows_compact!
        $sortedMatchedPrefixes = $matchedPrefixesAgg;
        usort($sortedMatchedPrefixes, function (array $a, array $b): int {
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
            'format' => 'compact_v1',
            'meta' => $meta,
            'total' => count($rowsCompact),
            'raw_rows_scanned' => $totalRawRowsScanned,
            'premium_count' => $premiumCount,
            'regular_count' => count($rowsCompact) - $premiumCount,
            'fresh_count' => $freshCount,
            'gacha_tried_count' => $gachaTriedCount,
            'gacha_success_count' => $gachaSuccessCount,
            'tracker_tg_match_count' => $trackerTgMatchCount,
            'tracker_any_match_count' => $trackerAnyMatchCount,
            'sources' => $sourcesDict,
            'prefixes_by_idx' => $matchedPrefixesAgg,
            'matched_prefixes' => $sortedMatchedPrefixes,
            'rows_compact' => $rowsCompact,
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
        RealtimeBridge::notify('nav_refresh', ['scope' => 'archives']);

        return response()->json([
            'ok' => true,
            'message' => 'File arsip berhasil dihapus.',
        ]);
    }
}
