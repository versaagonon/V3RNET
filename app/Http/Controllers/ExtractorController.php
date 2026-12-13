<?php

namespace App\Http\Controllers;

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

        $step = ($json['status'] ?? '') === 'already_authorized' ? 'scraping' : 'otp';
        $jobMeta = [
            'job_id' => $jobId,
            'phone' => '+' . $digits,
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
                $this->terminateAndDeleteSessionDir($sessionDir);
            }
        }
        $request->session()->forget('extractor_job');

        return response()->json([
            'ok' => true,
            'message' => 'Sesi Telegram dan data hasil scrape berhasil dihapus.',
        ]);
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
}
