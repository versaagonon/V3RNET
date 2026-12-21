<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;

class SiteSettings
{
    public const CACHE_KEY = 'v3rnet_site_settings_v1';
    public const DEFAULT_COMMUNITY_URL = 'https://t.me/+dKKBQ4CTVvRlNjA1';
    public const DEFAULT_ADMIN_USERNAME = 'V3rGGG';

    private static function storagePath(): string
    {
        return storage_path('app/site_settings.json');
    }

    public static function normalizeCommunityUrl(?string $raw): string
    {
        $val = preg_replace('/[\x00-\x1F\x7F]+/', '', trim((string) $raw)) ?? '';
        if ($val === '') {
            return self::DEFAULT_COMMUNITY_URL;
        }
        if (preg_match('#^https?://#i', $val)) {
            return filter_var($val, FILTER_VALIDATE_URL) ? $val : self::DEFAULT_COMMUNITY_URL;
        }
        if (str_contains($val, ':')) {
            // Reject non-http schemes such as javascript:, data:, vbscript:
            return self::DEFAULT_COMMUNITY_URL;
        }
        $clean = preg_replace('/[^a-zA-Z0-9_+.-]/', '', ltrim($val, '@/')) ?? '';
        return $clean !== '' ? 'https://t.me/' . $clean : self::DEFAULT_COMMUNITY_URL;
    }

    public static function normalizeAdminInput(?string $raw): array
    {
        $val = trim((string) $raw);
        if ($val === '') {
            $uname = self::DEFAULT_ADMIN_USERNAME;
            return [
                'username' => $uname,
                'handle' => '@' . $uname,
                'url' => 'https://t.me/' . $uname,
            ];
        }

        if (preg_match('#^https?://(?:t\.me|telegram\.me)/(.+)$#i', $val, $m)) {
            $path = trim($m[1], '/');
            $handle = str_starts_with($path, '+') ? $path : '@' . ltrim($path, '@');
            return [
                'username' => ltrim($path, '@'),
                'handle' => $handle,
                'url' => $val,
            ];
        }

        $clean = ltrim($val, '@/');
        if ($clean === '') {
            $clean = self::DEFAULT_ADMIN_USERNAME;
        }

        return [
            'username' => $clean,
            'handle' => str_starts_with($clean, '+') ? $clean : '@' . $clean,
            'url' => 'https://t.me/' . $clean,
        ];
    }

    public static function all(): array
    {
        return Cache::remember(self::CACHE_KEY, now()->addMinutes(10), static function () {
            $data = [];
            $path = self::storagePath();
            if (File::exists($path)) {
                $decoded = json_decode((string) File::get($path), true);
                if (is_array($decoded)) {
                    $data = $decoded;
                }
            }

            $communityUrl = self::normalizeCommunityUrl($data['community_url'] ?? null);
            $adminInfo = self::normalizeAdminInput($data['admin_username'] ?? ($data['admin_url'] ?? null));

            return [
                'community_url' => $communityUrl,
                'admin_username' => $adminInfo['username'],
                'admin_handle' => $adminInfo['handle'],
                'admin_url' => $adminInfo['url'],
            ];
        });
    }

    public static function save(string $communityUrl, string $adminUsernameOrUrl): array
    {
        $normalizedCommunity = self::normalizeCommunityUrl($communityUrl);
        $adminInfo = self::normalizeAdminInput($adminUsernameOrUrl);

        $payload = [
            'community_url' => $normalizedCommunity,
            'admin_username' => $adminInfo['username'],
            'admin_url' => $adminInfo['url'],
            'updated_at' => now()->toIso8601String(),
        ];

        $path = self::storagePath();
        File::ensureDirectoryExists(dirname($path));
        File::put($path, json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
        Cache::forget(self::CACHE_KEY);

        return self::all();
    }
}
