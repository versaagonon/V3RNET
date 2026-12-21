<?php

namespace App\Support;

use App\Models\User;

class RealtimeBridge
{
    public static function port(): int
    {
        $p = (int) env('REALTIME_PORT', 3105);

        return ($p > 0 && $p < 65536) ? $p : 3105;
    }

    public static function host(): string
    {
        return trim((string) env('REALTIME_HOST', '127.0.0.1')) ?: '127.0.0.1';
    }

    public static function rawAppKey(): string
    {
        $key = trim((string) config('app.key', ''));
        if (str_starts_with($key, 'base64:')) {
            $decoded = base64_decode(substr($key, 7), true);
            if ($decoded !== false && strlen($decoded) >= 16) {
                return $decoded;
            }
        }

        return strlen($key) >= 16 ? $key : '';
    }

    private static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    /**
     * Issues a 2-hour HMAC-SHA256 signed token verified statelessly by realtime.js.
     * Refuses to issue a token if APP_KEY is missing or weak (never uses a hardcoded fallback key).
     */
    public static function issueToken(User $user): string
    {
        $secret = self::rawAppKey();
        if ($secret === '' || $user->isBanned() || $user->isExpired()) {
            return '';
        }

        $role = $user->is_admin ? 'admin' : strtolower((string) ($user->role ?: 'user'));
        $payload = json_encode([
            'uid' => (int) $user->id,
            'role' => $role,
            'adm' => (bool) $user->is_admin,
            'tz' => UserTimezone::normalize($user->timezone ?? null),
            'iat' => time(),
            'exp' => time() + 7200,
        ], JSON_UNESCAPED_SLASHES);

        $b64 = self::base64UrlEncode((string) $payload);
        $sig = hash_hmac('sha256', $b64, $secret);

        return "{$b64}.{$sig}";
    }

    /**
     * Ultra-fast non-blocking loopback notification (<1ms) to realtime.js whenever DB state changes.
     * Silently no-ops if realtime.js is not running so web requests never fail or slow down.
     *
     * @param  array<string, mixed>  $payload
     */
    public static function notify(string $topic, array $payload = []): void
    {
        try {
            $secret = self::rawAppKey();
            if ($secret === '') {
                return;
            }

            $body = (string) json_encode([
                'topic' => $topic,
                'payload' => $payload,
                'ts' => microtime(true),
            ], JSON_UNESCAPED_SLASHES);

            $sig = hash_hmac('sha256', $body, $secret);
            $host = self::host();
            $port = self::port();

            $fp = @fsockopen($host, $port, $errno, $errstr, 0.04);
            if (! is_resource($fp)) {
                return;
            }

            stream_set_blocking($fp, false);
            $len = strlen($body);
            $req = "POST /internal/notify HTTP/1.1\r\n"
                . "Host: {$host}:{$port}\r\n"
                . "Content-Type: application/json\r\n"
                . "X-Realtime-Signature: {$sig}\r\n"
                . "Content-Length: {$len}\r\n"
                . "Connection: close\r\n\r\n"
                . $body;

            @fwrite($fp, $req);
            @fclose($fp);
        } catch (\Throwable) {
            // Never affect web requests
        }
    }
}
