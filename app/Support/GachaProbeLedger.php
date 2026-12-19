<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class GachaProbeLedger
{
    private static ?bool $tableExistsCache = null;

    public static function classifyFailureReason(string $message): string
    {
        $m = strtolower(trim($message));
        if (
            str_contains($m, 'stock') ||
            str_contains($m, 'habis') ||
            str_contains($m, 'unavailable') ||
            str_contains($m, 'tidak tersedia') ||
            str_contains($m, 'empty') ||
            str_contains($m, 'no number')
        ) {
            return 'out_of_stock';
        }

        return 'invalid';
    }

    public static function isTransientOrRateLimit(int $httpStatus, string $message): bool
    {
        if (in_array($httpStatus, [429, 502, 503, 504], true)) {
            return true;
        }
        $m = strtolower($message);
        return str_contains($m, 'too many') ||
            str_contains($m, 'rate limit') ||
            str_contains($m, 'connection timeout') ||
            str_contains($m, 'not configured');
    }

    public static function hasTable(): bool
    {
        if (self::$tableExistsCache !== null) {
            return self::$tableExistsCache;
        }
        try {
            self::$tableExistsCache = Schema::hasTable('gacha_number_probes');
            return self::$tableExistsCache;
        } catch (\Throwable) {
            return false;
        }
    }

    public static function resetTableCheckCache(): void
    {
        self::$tableExistsCache = null;
    }

    /**
     * Records a specific full-number gacha attempt (including Invalid Range / Out of stock)
     * without polluting user_numbers queue or leaderboard hit_rate.
     */
    public static function record(
        string $numberDigits,
        ?int $userId,
        string $resultKind = 'invalid',
        string $message = ''
    ): void {
        $digits = preg_replace('/\D+/', '', $numberDigits) ?? '';
        if (strlen($digits) < 8 || strlen($digits) > 20) {
            return;
        }

        $now = now();
        $cleanMsg = substr(trim($message), 0, 185);
        $cleanResult = substr(trim($resultKind) ?: 'invalid', 0, 30);

        if (self::hasTable()) {
            try {
                $existing = DB::table('gacha_number_probes')
                    ->where('number_digits', $digits)
                    ->first(['id', 'attempts_count']);

                if ($existing) {
                    DB::table('gacha_number_probes')
                        ->where('id', $existing->id)
                        ->update([
                            'attempts_count' => ((int) $existing->attempts_count) + 1,
                            'last_result' => $cleanResult,
                            'last_message' => $cleanMsg ?: null,
                            'last_user_id' => $userId,
                            'last_tried_at' => $now,
                        ]);
                } else {
                    DB::table('gacha_number_probes')->insert([
                        'number_digits' => $digits,
                        'attempts_count' => 1,
                        'last_result' => $cleanResult,
                        'last_message' => $cleanMsg ?: null,
                        'last_user_id' => $userId,
                        'first_tried_at' => $now,
                        'last_tried_at' => $now,
                    ]);
                }
            } catch (\Throwable $e) {
                Log::warning('GachaProbeLedger DB write fallback: ' . $e->getMessage());
                self::recordToFallbackFile($digits, $userId, $cleanResult, $cleanMsg, $now->format('Y-m-d H:i:s'));
            }
        } else {
            self::recordToFallbackFile($digits, $userId, $cleanResult, $cleanMsg, $now->format('Y-m-d H:i:s'));
        }

        Cache::forget('v3r_ext_global_gacha_v2');
    }

    /**
     * Reads all recorded gacha probes as phoneDigits => [cnt, lastResult, lastAt, lastUser].
     *
     * @return array<string, array{cnt:int, result:string, last_at:?string, last_user:?string}>
     */
    public static function readAllMap(): array
    {
        $map = [];

        // 1. Read fallback JSON ledger if present (preserves pre-migration attempts too!)
        $file = self::fallbackFilePath();
        if (is_file($file)) {
            $raw = json_decode((string) @file_get_contents($file), true);
            if (is_array($raw)) {
                foreach ($raw as $digits => $info) {
                    if (! is_array($info)) {
                        continue;
                    }
                    $d = preg_replace('/\D+/', '', (string) $digits) ?? '';
                    if ($d === '') {
                        continue;
                    }
                    $map[$d] = [
                        'cnt' => max(1, (int) ($info['cnt'] ?? 1)),
                        'result' => (string) ($info['result'] ?? 'invalid'),
                        'last_at' => ! empty($info['last_at']) ? substr((string) $info['last_at'], 0, 16) : null,
                        'last_user' => ! empty($info['last_user']) ? (string) $info['last_user'] : null,
                    ];
                }
            }
        }

        // 2. Read DB table if migrated
        if (self::hasTable()) {
            try {
                $rows = DB::table('gacha_number_probes')
                    ->leftJoin('users', 'users.id', '=', 'gacha_number_probes.last_user_id')
                    ->select([
                        'gacha_number_probes.number_digits',
                        'gacha_number_probes.attempts_count',
                        'gacha_number_probes.last_result',
                        'gacha_number_probes.last_tried_at',
                        DB::raw('COALESCE(users.username, users.name) as actor_name'),
                    ])
                    ->get();

                foreach ($rows as $r) {
                    $d = (string) $r->number_digits;
                    if ($d === '') {
                        continue;
                    }
                    $cnt = max(1, (int) $r->attempts_count);
                    $lastAt = $r->last_tried_at ? substr((string) $r->last_tried_at, 0, 16) : null;
                    $who = trim((string) ($r->actor_name ?? '')) ?: null;
                    $resKind = (string) ($r->last_result ?: 'invalid');

                    if (! isset($map[$d])) {
                        $map[$d] = [
                            'cnt' => $cnt,
                            'result' => $resKind,
                            'last_at' => $lastAt,
                            'last_user' => $who,
                        ];
                    } else {
                        $map[$d]['cnt'] = max($map[$d]['cnt'], $cnt);
                        $map[$d]['result'] = $resKind;
                        if ($lastAt !== null) {
                            $map[$d]['last_at'] = $lastAt;
                        }
                        if ($who !== null) {
                            $map[$d]['last_user'] = $who;
                        }
                    }
                }
            } catch (\Throwable $e) {
                Log::warning('GachaProbeLedger DB read warning: ' . $e->getMessage());
            }
        }

        return $map;
    }

    private static function fallbackFilePath(): string
    {
        return storage_path('app/gacha_probes_ledger.json');
    }

    private static function recordToFallbackFile(
        string $digits,
        ?int $userId,
        string $resultKind,
        string $message,
        string $nowStr
    ): void {
        try {
            $path = self::fallbackFilePath();
            $dir = dirname($path);
            if (! is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }

            $actor = null;
            if ($userId) {
                try {
                    $u = DB::table('users')->where('id', $userId)->first(['username', 'name']);
                    if ($u) {
                        $actor = trim((string) ($u->username ?: $u->name)) ?: null;
                    }
                } catch (\Throwable) {
                }
            }

            $fh = @fopen($path, 'c+');
            if (! $fh) {
                return;
            }
            if (flock($fh, LOCK_EX)) {
                $existingRaw = stream_get_contents($fh);
                $data = is_string($existingRaw) && $existingRaw !== ''
                    ? (json_decode($existingRaw, true) ?: [])
                    : [];
                if (! is_array($data)) {
                    $data = [];
                }

                $prevCnt = isset($data[$digits]['cnt']) ? (int) $data[$digits]['cnt'] : 0;
                $data[$digits] = [
                    'cnt' => $prevCnt + 1,
                    'result' => $resultKind,
                    'msg' => $message,
                    'last_at' => $nowStr,
                    'last_user' => $actor,
                ];

                ftruncate($fh, 0);
                rewind($fh);
                fwrite($fh, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
                fflush($fh);
                flock($fh, LOCK_UN);
            }
            fclose($fh);
            @chmod($path, 0600);
        } catch (\Throwable) {
        }
    }
}
