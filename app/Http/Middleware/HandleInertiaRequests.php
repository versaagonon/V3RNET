<?php

namespace App\Http\Middleware;

use App\Http\Controllers\BroadcastMessageController;
use App\Support\RealtimeBridge;
use App\Support\SiteSettings;
use App\Support\UserTimezone;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Inertia\Middleware;

class HandleInertiaRequests extends Middleware
{
    /**
     * The root template that is loaded on the first page visit.
     *
     * @var string
     */
    protected $rootView = 'app';

    /**
     * Determine the current asset version.
     */
    public function version(Request $request): ?string
    {
        return parent::version($request);
    }

    /**
     * Define the props that are shared by default.
     *
     * @return array<string, mixed>
     */
    public function share(Request $request): array
    {
        $user = $request->user();

        return [
            ...parent::share($request),
            'auth' => [
                'user' => $user ? [
                    'id' => $user->id,
                    'name' => $user->name,
                    'username' => $user->username,
                    'email' => $user->email,
                    'phone_number' => $user->phone_number,
                    'avatar_url' => $user->avatar_url,
                    'is_admin' => (bool) $user->is_admin,
                    'role' => $user->is_admin ? 'admin' : ($user->role ?: 'user'),
                    'timezone' => UserTimezone::forUser($user, $request),
                    'timezone_meta' => UserTimezone::meta(UserTimezone::forUser($user, $request)),
                    'expired_at' => $user->expired_at?->toIso8601String(),
                    'is_banned' => (bool) $user->is_banned,
                    'ban_reason' => $user->ban_reason,
                ] : null,
            ],
            'banned_notice' => fn () => $request->session()->get('banned_notice'),
            'notifications' => fn () => BroadcastMessageController::buildPayloadForUser($user),
            'detected_lang' => fn () => self::detectPreferredLang($request),
            'site_links' => fn () => SiteSettings::all(),
            'realtime' => fn () => $user ? [
                'token' => RealtimeBridge::issueToken($user),
                'path' => '/v3rnet/realtime/stream',
                'local_port' => RealtimeBridge::port(),
            ] : null,
        ];
    }

    public static function detectPreferredLang(Request $request): string
    {
        if ($request->hasSession()) {
            $sessLang = $request->session()->get('v3rnet_detected_lang');
            if (is_string($sessLang) && in_array($sessLang, ['id', 'en', 'zh'], true)) {
                return $sessLang;
            }
        }

        $resolved = 'id';
        $country = self::resolveCountryCode($request);
        if ($country !== null) {
            if (in_array($country, ['CN', 'HK', 'TW', 'MO'], true)) {
                $resolved = 'zh';
            } elseif ($country === 'ID') {
                $resolved = 'id';
            } else {
                $resolved = 'en';
            }
        } else {
            $accept = strtolower((string) $request->header('Accept-Language', ''));
            if ($accept !== '') {
                if (preg_match('/\bzh(?:-[a-z]+)?\b/', $accept)) {
                    $resolved = 'zh';
                } elseif (preg_match('/\bid(?:-[a-z]+)?\b/', $accept)) {
                    $resolved = 'id';
                } elseif (preg_match('/\ben(?:-[a-z]+)?\b/', $accept)) {
                    $resolved = 'en';
                }
            }
        }

        if ($request->hasSession()) {
            $request->session()->put('v3rnet_detected_lang', $resolved);
        }

        return $resolved;
    }

    private static function resolveCountryCode(Request $request): ?string
    {
        foreach (['CF-IPCountry', 'X-Country-Code', 'X-Vercel-IP-Country', 'GeoIP-Country-Code'] as $header) {
            $val = strtoupper(trim((string) $request->header($header, '')));
            if (preg_match('/^[A-Z]{2}$/', $val) && ! in_array($val, ['XX', 'T1'], true)) {
                return $val;
            }
        }

        $ip = (string) $request->ip();
        if ($ip === '' || ! filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
            return null;
        }

        $cacheKey = 'v3rnet_geo_cc_' . md5($ip);
        if (Cache::has($cacheKey)) {
            $cached = Cache::get($cacheKey);
            return is_string($cached) && $cached !== '' ? $cached : null;
        }

        try {
            $resp = Http::connectTimeout(1)->timeout(1.2)->get("https://ipwho.is/{$ip}", [
                'fields' => 'success,country_code',
            ]);
            if ($resp->successful()) {
                $cc = strtoupper(trim((string) ($resp->json('country_code') ?? '')));
                if ((bool) $resp->json('success') === true && preg_match('/^[A-Z]{2}$/', $cc)) {
                    Cache::put($cacheKey, $cc, now()->addHours(24));
                    return $cc;
                }
            }
        } catch (\Throwable) {
            // Never delay page load if Geo-IP endpoint is unreachable
        }

        Cache::put($cacheKey, '', now()->addMinutes(30));
        return null;
    }
}
