<?php

namespace App\Support;

use App\Models\User;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;

class UserTimezone
{
    public const DEFAULT_TZ = 'Asia/Jakarta';

    /**
     * Curated timezone labels & friendly short abbreviations for international V3RNET operators.
     *
     * @var array<string, array{abbr: string, region: string}>
     */
    public const PRESETS = [
        'Asia/Jakarta' => ['abbr' => 'WIB', 'region' => 'Indonesia Barat (Jakarta)'],
        'Asia/Makassar' => ['abbr' => 'WITA', 'region' => 'Indonesia Tengah (Makassar / Bali)'],
        'Asia/Jayapura' => ['abbr' => 'WIT', 'region' => 'Indonesia Timur (Jayapura)'],
        'Asia/Shanghai' => ['abbr' => 'CST', 'region' => 'China (Beijing / Shanghai)'],
        'Asia/Hong_Kong' => ['abbr' => 'HKT', 'region' => 'Hong Kong / Taiwan / Singapore'],
        'Asia/Tehran' => ['abbr' => 'IRST', 'region' => 'Iran (Tehran)'],
        'Asia/Riyadh' => ['abbr' => 'AST', 'region' => 'Saudi Arabia (Riyadh)'],
        'Asia/Dubai' => ['abbr' => 'GST', 'region' => 'UAE (Dubai)'],
        'Asia/Kolkata' => ['abbr' => 'IST', 'region' => 'India (New Delhi)'],
        'Asia/Bangkok' => ['abbr' => 'ICT', 'region' => 'Thailand / Vietnam (Bangkok)'],
        'Asia/Tokyo' => ['abbr' => 'JST', 'region' => 'Japan / Korea (Tokyo)'],
        'Europe/Moscow' => ['abbr' => 'MSK', 'region' => 'Russia (Moscow)'],
        'Europe/Istanbul' => ['abbr' => 'TRT', 'region' => 'Turkey (Istanbul)'],
        'Europe/Berlin' => ['abbr' => 'CET', 'region' => 'Europe Central (Berlin / Paris)'],
        'Europe/London' => ['abbr' => 'GMT', 'region' => 'United Kingdom (London)'],
        'America/New_York' => ['abbr' => 'EST', 'region' => 'America East (New York)'],
        'America/Chicago' => ['abbr' => 'CST-US', 'region' => 'America Central (Chicago)'],
        'America/Los_Angeles' => ['abbr' => 'PST', 'region' => 'America West (Los Angeles)'],
        'America/Sao_Paulo' => ['abbr' => 'BRT', 'region' => 'Brazil (São Paulo)'],
        'Africa/Cairo' => ['abbr' => 'EET', 'region' => 'Egypt (Cairo)'],
        'Africa/Abidjan' => ['abbr' => 'GMT', 'region' => 'Ivory Coast / West Africa'],
        'UTC' => ['abbr' => 'UTC', 'region' => 'Universal Time (UTC)'],
    ];

    public static function isValid(?string $tz): bool
    {
        if (! is_string($tz)) {
            return false;
        }
        $trimmed = trim($tz);
        if ($trimmed === '') {
            return false;
        }

        static $validSet = null;
        if ($validSet === null) {
            $validSet = array_fill_keys(timezone_identifiers_list(), true);
        }

        return isset($validSet[$trimmed]);
    }

    public static function normalize(?string $tz): string
    {
        $trimmed = is_string($tz) ? trim($tz) : '';

        return self::isValid($trimmed) ? $trimmed : self::DEFAULT_TZ;
    }

    public static function saveForUser(?User $user, string $tz, ?Request $request = null): string
    {
        $normalized = self::normalize($tz);

        if ($user) {
            try {
                Cache::forever('v3rnet_user_tz_pref:' . $user->id, $normalized);
            } catch (\Throwable) {
            }

            try {
                if (Schema::hasColumn('users', 'timezone')) {
                    $user->timezone = $normalized;
                    $user->save();
                }
            } catch (\Throwable) {
            }
        }

        if ($request && $request->hasSession()) {
            $request->session()->put('v3rnet_user_tz', $normalized);
        }

        return $normalized;
    }

    public static function forUser(?User $user, ?Request $request = null): string
    {
        if ($request && $request->hasSession()) {
            $sessTz = $request->session()->get('v3rnet_user_tz');
            if (is_string($sessTz) && self::isValid($sessTz)) {
                return trim($sessTz);
            }
        }

        if ($user) {
            try {
                $cachedTz = Cache::get('v3rnet_user_tz_pref:' . $user->id);
                if (is_string($cachedTz) && self::isValid($cachedTz)) {
                    return trim($cachedTz);
                }
            } catch (\Throwable) {
            }

            if (is_string($user->timezone ?? null) && self::isValid($user->timezone)) {
                return trim($user->timezone);
            }
        }

        return self::DEFAULT_TZ;
    }

    public static function resolveFromRequest(Request $request): string
    {
        $queryTz = $request->query('tz') ?? $request->input('tz');
        if (is_string($queryTz) && self::isValid($queryTz)) {
            return trim($queryTz);
        }

        return self::forUser($request->user(), $request);
    }

    /**
     * @return array{tz: string, abbr: string, offset_label: string, full_label: string, offset_minutes_from_wib: int}
     */
    public static function meta(?string $tz): array
    {
        $normalized = self::normalize($tz);
        $now = Carbon::now($normalized);
        $wibNow = Carbon::now(self::DEFAULT_TZ);

        $utcMin = (int) $now->utcOffset();
        $sign = $utcMin >= 0 ? '+' : '-';
        $absMin = abs($utcMin);
        $hrs = intdiv($absMin, 60);
        $mins = $absMin % 60;
        $offsetLabel = $mins > 0
            ? sprintf('UTC%s%d:%02d', $sign, $hrs, $mins)
            : sprintf('UTC%s%d', $sign, $hrs);

        $preset = self::PRESETS[$normalized] ?? null;
        $abbr = $preset['abbr'] ?? ($now->format('T') ?: $offsetLabel);
        if (preg_match('/^[+-]\d{2,4}$/', $abbr)) {
            $abbr = $offsetLabel;
        }

        return [
            'tz' => $normalized,
            'abbr' => $abbr,
            'offset_label' => $offsetLabel,
            'full_label' => "{$abbr} ({$offsetLabel})",
            'offset_minutes_from_wib' => $utcMin - (int) $wibNow->utcOffset(),
        ];
    }

    /**
     * Converts a 'Y-m-d H:i:s' timestamp recorded in Asia/Jakarta (WIB) into the target display timezone.
     */
    public static function convertWibTime(?string $wibDateTime, string $displayTz, string $format = 'H:i:s'): string
    {
        $raw = trim((string) $wibDateTime);
        if ($raw === '' || $raw === '--:--:--') {
            return '--:--:--';
        }

        $targetTz = self::normalize($displayTz);
        if ($targetTz === self::DEFAULT_TZ && strlen($raw) >= 19 && $format === 'H:i:s') {
            return substr($raw, 11, 8);
        }

        try {
            return Carbon::parse($raw, self::DEFAULT_TZ)->setTimezone($targetTz)->format($format);
        } catch (\Throwable) {
            return strlen($raw) >= 19 ? substr($raw, 11, 8) : $raw;
        }
    }
}
