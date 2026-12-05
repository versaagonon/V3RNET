<?php

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class ZenexApiService
{
    private string $apiKey;
    private string $coreUrl;
    private string $webUrl;

    /**
     * Country & primary carrier prefix lookup used only as enrichment fallback
     * when /v1/active-ranges omits country/operator fields that /global-broadcast hasn't seen yet.
     */
    private const PREFIX_GEO_MAP = [
        '1868' => ['Trinidad & Tobago', 'Digicel / Others', 'tt'],
        '380' => ['Ukraine', 'UkrTelekom / Lycamobile', 'ua'],
        '374' => ['Armenia', 'Team / Ucom / Viva', 'am'],
        '263' => ['Zimbabwe', 'Econet / NetOne', 'zw'],
        '225' => ['Ivory Coast', 'Moov / Orange / MTN', 'ci'],
        '998' => ['Uzbekistan', 'Uzmobile / Beeline / UMS', 'uz'],
        '996' => ['Kyrgyzstan', 'Nur Telecom / Megacom', 'kg'],
        '992' => ['Tajikistan', 'Tcell / Babilon-M', 'tj'],
        '855' => ['Cambodia', 'CELLCARD / Smart', 'kh'],
        '261' => ['Madagascar', 'Telma / Orange', 'mg'],
        '254' => ['Kenya', 'Safaricom', 'ke'],
        '255' => ['Tanzania', 'Mobtel / Vodacom', 'tz'],
        '880' => ['Bangladesh', 'Grameenphone / Banglalink', 'bd'],
        '235' => ['Chad', 'Moov (Millicom) / Airtel', 'td'],
        '234' => ['Nigeria', 'MTN / Airtel', 'ng'],
        '232' => ['Sierra Leone', 'Airtel (Orange)', 'sl'],
        '228' => ['Togo', 'Togocell / Moov', 'tg'],
        '227' => ['Niger', 'Sahelcom / Airtel', 'ne'],
        '224' => ['Guinea', 'MTN / Orange', 'gn'],
        '223' => ['Mali', 'Orange / Malitel', 'ml'],
        '249' => ['Sudan', 'Zain', 'sd'],
        '236' => ['Central African Rep', 'Orange / Telecel', 'cf'],
        '212' => ['Morocco', 'Orange / Inwi / IAM', 'ma'],
        '213' => ['Algeria', 'Optimum (Orascom) / Djezzy', 'dz'],
        '508' => ['St Pierre & Miquelon', 'Mobile', 'pm'],
        '504' => ['Honduras', 'Celtel (Tigo)', 'hn'],
        '591' => ['Bolivia', 'Telcel (Tigo) / Entel', 'bo'],
        '593' => ['Ecuador', 'Allegro / Claro', 'ec'],
        '598' => ['Uruguay', 'Movistar / Antel', 'uy'],
        '964' => ['Iraq', 'Asia Cell / Zain', 'iq'],
        '965' => ['Kuwait', 'Wataniya / Zain', 'kw'],
        '968' => ['Oman', 'Omantel / Ooredoo', 'om'],
        '960' => ['Maldives', 'Dhiraagu / Ooredoo', 'mv'],
        '977' => ['Nepal', 'Ncell (SPICE) / NT', 'np'],
        '375' => ['Belarus', 'MTS / A1 / life:)', 'by'],
        '243' => ['DR Congo', 'Vodacom / Airtel / Orange', 'cd'],
        '237' => ['Cameroon', 'MTN / Orange', 'cm'],
        '95' => ['Myanmar', 'Telenor (ATOM) / MPT', 'mm'],
        '92' => ['Pakistan', 'Jazz / Telenor / Zong', 'pk'],
        '66' => ['Thailand', 'AIS / TrueMove', 'th'],
        '62' => ['Indonesia', 'Axis / Exelcom / Indosat', 'id'],
        '60' => ['Malaysia', 'Maxis / Celcom', 'my'],
        '58' => ['Venezuela', 'Digitel / Movistar', 've'],
        '51' => ['Peru', 'Claro / Movistar', 'pe'],
        '49' => ['Germany', 'O2 / T-Mobile / Vodafone D2', 'de'],
        '45' => ['Denmark', 'TDC / Telenor / HI3G', 'dk'],
        '44' => ['United Kingdom', 'EE / Vodafone / O2', 'gb'],
        '39' => ['Italy', 'TIM / Vodafone', 'it'],
        '20' => ['Egypt', 'Etisalat / Vodafone', 'eg'],
        '7' => ['Russia / Kazakhstan', 'MTS / Beeline', 'ru'],
        '1' => ['USA / Canada', 'Mobile Carrier', 'us'],
    ];

    public function __construct()
    {
        $this->apiKey = (string) config('services.zenex.api_key', '');
        $this->coreUrl = rtrim((string) config('services.zenex.core_url', 'https://api.zenexnetwork.com'), '/');
        $this->webUrl = rtrim((string) config('services.zenex.web_url', 'https://www.zenexnetwork.com'), '/');
    }

    public function provisionNumber(string $range, bool $isNational = false, bool $removePlus = false): array
    {
        $cleanRange = trim($range);
        if ($cleanRange === '') {
            return [
                'ok' => false,
                'status' => 400,
                'message' => 'Range parameter is required.',
                'data' => null,
            ];
        }

        try {
            $resp = Http::withHeaders([
                'mapikey' => $this->apiKey,
                'Accept' => 'application/json',
            ])->timeout(15)->post("{$this->coreUrl}/v1/getnum", [
                'range' => $cleanRange,
                'is_national' => $isNational,
                'remove_plus' => $removePlus,
            ]);

            $json = $resp->json() ?? [];
            $ok = $resp->successful() && !empty($json['data']);
            $rawMsg = (string) ($json['message'] ?? ($ok ? 'Virtual number provisioned successfully' : 'Failed to provision number'));

            return [
                'ok' => $ok,
                'status' => $resp->status(),
                'message' => $this->maskUpstreamBranding($rawMsg),
                'data' => $json['data'] ?? null,
                'meta' => $json['meta'] ?? ['code' => $resp->status(), 'status' => $ok ? 'success' : 'error'],
            ];
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'status' => 502,
                'message' => 'V3RNET Core connection error: ' . $e->getMessage(),
                'data' => null,
            ];
        }
    }

    public function fetchOtps(): array
    {
        $liveOtps = [];
        $ok = false;
        $status = 502;
        $message = 'Live SMS records loaded from rolling cache';

        try {
            $resp = Http::withHeaders([
                'mapikey' => $this->apiKey,
                'Accept' => 'application/json',
            ])->timeout(12)->get("{$this->coreUrl}/v1/numsuccess/info");

            $status = $resp->status();
            $ok = $resp->successful();
            $json = $resp->json() ?? [];
            $message = $this->maskUpstreamBranding((string) ($json['message'] ?? 'Live SMS records fetched'));
            $rawOtps = $json['data']['otps'] ?? $json['data'] ?? [];
            if (!is_array($rawOtps)) {
                $rawOtps = [];
            }

            $liveOtps = array_map(function ($item) {
                $msg = $this->maskUpstreamBranding((string) ($item['otp'] ?? $item['message'] ?? ''));
                $extracted = $this->extractOtpCode($msg);

                return [
                    'nid' => $this->maskNid((string) ($item['nid'] ?? $item['id'] ?? '')),
                    'number' => (string) ($item['number'] ?? ''),
                    'otp' => $msg,
                    'extracted_code' => $extracted,
                    'country' => (string) ($item['country'] ?? 'Unknown'),
                    'operator' => (string) ($item['operator'] ?? 'Unknown'),
                    'created_at' => (string) ($item['created_at'] ?? now()->format('Y-m-d H:i:s')),
                ];
            }, $rawOtps);
        } catch (\Throwable $e) {
            $message = 'Failed to reach V3RNET OTP engine (serving cached records): ' . $e->getMessage();
        }

        $mergedOtps = $this->mergeIntoRollingOtps($liveOtps, $this->loadOtpsFromLocalHistory());

        return [
            'ok' => $ok || !empty($mergedOtps),
            'status' => $status,
            'message' => $this->maskUpstreamBranding($message),
            'otps' => $mergedOtps,
            'fetched_at' => now()->format('h:i:s A'),
        ];
    }

    private function maskUpstreamBranding(string $text): string
    {
        if ($text === '') {
            return '';
        }
        return str_ireplace(
            ['api.zenexnetwork.com', 'www.zenexnetwork.com', 'zenexnetwork.com', 'zenexnetwork', 'zenex'],
            ['api.v3rnet.io', 'v3rnet.io', 'v3rnet.io', 'v3rnet', 'V3RNET'],
            $text
        );
    }

    private function maskNid(string $nid): string
    {
        $clean = trim($nid);
        if ($clean === '') {
            return '';
        }
        return (string) preg_replace('/^ZX_/i', 'V3R_', $clean);
    }

    private function extractOtpCode(string $msg): ?string
    {
        if (preg_match('/\b(\d{4,8})\b/', $msg, $m)) {
            return $m[1];
        }
        if (preg_match('/\b(\d{3})[-\s](\d{3})\b/', $msg, $m2)) {
            return $m2[1] . $m2[2];
        }
        return null;
    }

    private function mergeIntoRollingOtps(array $liveOtps, array $historyOtps): array
    {
        $cached = Cache::get('v3rnet_rolling_otps', []);
        if (!is_array($cached)) {
            $cached = [];
        }

        $byKey = [];
        // Priority: live API items override cached/history items with identical key
        foreach (array_merge($liveOtps, $cached, $historyOtps) as $item) {
            if (!is_array($item)) {
                continue;
            }
            $digits = preg_replace('/\D+/', '', (string) ($item['number'] ?? '')) ?? '';
            if ($digits === '') {
                continue;
            }
            $nid = $this->maskNid((string) ($item['nid'] ?? ''));
            $item['nid'] = $nid;
            $code = (string) ($item['extracted_code'] ?? '');
            $dedupKey = $nid !== ''
                ? 'nid:' . $nid
                : 'num:' . $digits . '|code:' . ($code !== '' ? $code : md5((string) ($item['otp'] ?? '')));

            if (!isset($byKey[$dedupKey])) {
                $byKey[$dedupKey] = $item;
            }
        }

        $merged = array_values($byKey);
        usort($merged, static fn ($a, $b) => strcmp((string) ($b['created_at'] ?? ''), (string) ($a['created_at'] ?? '')));
        if (count($merged) > 300) {
            $merged = array_slice($merged, 0, 300);
        }

        Cache::put('v3rnet_rolling_otps', $merged, now()->addHours(24));
        return $merged;
    }

    private function loadOtpsFromLocalHistory(): array
    {
        $logPath = base_path('../riwayat/laporan.txt');
        if (!is_file($logPath) || !is_readable($logPath)) {
            return [];
        }

        $lines = @file($logPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines) || empty($lines)) {
            return [];
        }

        $recent = array_slice($lines, -500);
        $recovered = [];
        foreach ($recent as $line) {
            if (preg_match('/^\[(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})\]\s+\[([A-Z0-9_]+)\s*\]\s+\+?(\d{7,16})\s+\|\s+Prefix:\s+\S+\s+\|\s+([^|(]+)\(([^)]+)\)\s+\|\s+OTP:\s+(\d{4,8})\b/u', $line, $m)) {
                $ts = trim($m[1]);
                $outcome = trim($m[2]);
                $digits = trim($m[3]);
                $country = trim($m[4]);
                $operator = trim($m[5]);
                $code = trim($m[6]);

                $recovered[] = [
                    'nid' => 'LOG_' . md5($digits . '|' . $code),
                    'number' => $digits,
                    'otp' => "Telegram OTP: {$code} ({$outcome})",
                    'extracted_code' => $code,
                    'country' => $country !== '' ? $country : 'Unknown',
                    'operator' => $operator !== '' ? $operator : 'Unknown',
                    'created_at' => $ts,
                ];
            }
        }

        return array_reverse($recovered);
    }

    public function fetchActiveRanges(bool $forceFresh = false): array
    {
        if ($forceFresh) {
            Cache::forget('v3rnet_active_ranges');
        }

        return Cache::remember('v3rnet_active_ranges', now()->addSeconds(30), function () {
            try {
                $resp = Http::withHeaders([
                    'mapikey' => $this->apiKey,
                    'Accept' => 'application/json',
                ])->timeout(12)->get("{$this->coreUrl}/v1/active-ranges");

                $json = $resp->json() ?? [];
                $raw = $json['data']['active_ranges'] ?? [];
                if (!is_array($raw)) {
                    $raw = [];
                }

                return [
                    'ok' => $resp->successful() && ($json['success'] ?? true),
                    'status' => $resp->status(),
                    'message' => $json['message'] ?? 'Global routing ranges fetched',
                    'cached' => (bool) ($json['cached'] ?? false),
                    'ranges' => array_values(array_map(function ($r) {
                        $range = strtoupper(trim((string) ($r['range'] ?? '')));
                        $service = trim((string) ($r['service'] ?? 'OTHER'));
                        [$country, $operator, $iso] = $this->resolveGeoFromRange($range);

                        return [
                            'range' => $range,
                            'service' => $service,
                            'tag' => trim((string) ($r['tag'] ?? 'General')),
                            'hits' => (int) ($r['hits'] ?? 0),
                            'country' => $country,
                            'operator' => $operator,
                            'iso' => $iso,
                        ];
                    }, $raw)),
                ];
            } catch (\Throwable $e) {
                return [
                    'ok' => false,
                    'status' => 502,
                    'message' => 'Error fetching active-ranges: ' . $e->getMessage(),
                    'cached' => false,
                    'ranges' => [],
                ];
            }
        });
    }

    public function fetchGlobalBroadcast(bool $forceFresh = false): array
    {
        if ($forceFresh) {
            Cache::forget('v3rnet_global_broadcast');
        }

        return Cache::remember('v3rnet_global_broadcast', now()->addSeconds(5), function () {
            try {
                $resp = Http::withHeaders([
                    'mapikey' => $this->apiKey,
                    'Accept' => 'application/json',
                ])->timeout(12)->get("{$this->webUrl}/api/v1/global-broadcast");

                $json = $resp->json() ?? [];
                $raw = $json['data'] ?? [];
                if (!is_array($raw)) {
                    $raw = [];
                }

                $normalized = array_values(array_map(function ($item) {
                    $number = trim((string) ($item['number'] ?? ''));
                    $range = $this->normalizeNumberToRange($number);
                    $timeMs = (int) ($item['time'] ?? 0);
                    $tsSec = $timeMs > 0 ? (int) floor($timeMs / 1000) : time();
                    $service = strtoupper(trim((string) ($item['service'] ?? 'OTHER')));
                    $country = trim((string) ($item['country'] ?? 'Unknown'));
                    $operator = trim((string) ($item['operator'] ?? 'Mobile'));

                    return [
                        'id' => (string) ($item['id'] ?? md5($number . $tsSec . ($item['otp'] ?? ''))),
                        'number' => $number,
                        'range' => $range,
                        'otp' => (string) ($item['otp'] ?? ''),
                        'service' => $service,
                        'country' => $country,
                        'operator' => $operator,
                        'time' => $timeMs,
                        'time_sec' => $tsSec,
                        'time_formatted' => date('h:i:s A', $tsSec),
                    ];
                }, $raw));

                $this->mergeIntoRollingDirectory($normalized);

                return [
                    'ok' => $resp->successful() && ($json['success'] ?? true),
                    'status' => $resp->status(),
                    'message' => $json['message'] ?? 'Global Live Feed Fetched Successfully!',
                    'count' => count($normalized),
                    'events' => $normalized,
                ];
            } catch (\Throwable $e) {
                return [
                    'ok' => false,
                    'status' => 502,
                    'message' => 'Error fetching global-broadcast: ' . $e->getMessage(),
                    'count' => 0,
                    'events' => [],
                ];
            }
        });
    }

    public function buildConsoleSnapshot(bool $forceFresh = false): array
    {
        $activeRes = $this->fetchActiveRanges($forceFresh);
        $broadcastRes = $this->fetchGlobalBroadcast($forceFresh);

        $rollingEvents = Cache::get('v3rnet_rolling_broadcast', []);
        $feedEvents = !empty($broadcastRes['events']) ? $broadcastRes['events'] : $rollingEvents;

        // Index known geo metadata observed directly from global-broadcast events
        $liveGeoByRange = [];
        foreach ($rollingEvents as $ev) {
            if (!empty($ev['range']) && empty($liveGeoByRange[$ev['range']])) {
                $liveGeoByRange[$ev['range']] = [
                    'country' => $ev['country'],
                    'operator' => $ev['operator'],
                ];
            }
        }

        // Aggregate Top Apps & Top Hit Ranges directly from API routes
        $appHits = [];
        $topHitRanges = [];
        $totalHits = 0;

        foreach ($activeRes['ranges'] as $route) {
            $svcUpper = strtoupper($route['service'] ?: 'OTHER');
            $hits = (int) $route['hits'];
            $totalHits += $hits;
            $appHits[$svcUpper] = ($appHits[$svcUpper] ?? 0) + $hits;

            $geo = $liveGeoByRange[$route['range']] ?? null;
            $topHitRanges[] = [
                'range' => $route['range'],
                'service' => $svcUpper,
                'tag' => $route['tag'] ?: 'General',
                'hits' => $hits,
                'country' => $geo['country'] ?? $route['country'],
                'operator' => $geo['operator'] ?? $route['operator'],
            ];
        }

        // Fallback/supplement Top Apps from rolling broadcast if active-ranges is empty
        if (empty($appHits)) {
            foreach ($rollingEvents as $ev) {
                $svcUpper = strtoupper($ev['service'] ?: 'OTHER');
                $appHits[$svcUpper] = ($appHits[$svcUpper] ?? 0) + 1;
                $totalHits++;
            }
        }

        arsort($appHits);
        $topApps = [];
        foreach (array_slice($appHits, 0, 10, true) as $app => $hits) {
            $topApps[] = [
                'name' => $app,
                'hits' => $hits,
            ];
        }

        usort($topHitRanges, fn ($a, $b) => $b['hits'] <=> $a['hits']);
        $topHitRanges = array_slice($topHitRanges, 0, 25);

        // Compute Carrier Distribution from live rolling broadcast stream
        $carrierCounts = [];
        foreach ($rollingEvents as $ev) {
            $op = trim((string) ($ev['operator'] ?? 'Mobile')) ?: 'Mobile';
            $carrierCounts[$op] = ($carrierCounts[$op] ?? 0) + 1;
        }
        arsort($carrierCounts);
        $carrierTotal = max(1, array_sum($carrierCounts));
        $carrierDist = [];
        foreach (array_slice($carrierCounts, 0, 8, true) as $carrier => $cnt) {
            $carrierDist[] = [
                'name' => $carrier,
                'count' => $cnt,
                'percent' => round(($cnt / $carrierTotal) * 100, 1),
            ];
        }

        return [
            'ok' => $activeRes['ok'] || $broadcastRes['ok'],
            'synced_at' => now()->format('h:i:s A'),
            'api_status' => [
                'active_ranges_ok' => $activeRes['ok'],
                'global_broadcast_ok' => $broadcastRes['ok'],
                'active_ranges_msg' => $activeRes['message'],
                'global_broadcast_msg' => $broadcastRes['message'],
            ],
            'stats' => [
                'total_active_routes' => count($activeRes['ranges']),
                'total_hits' => $totalHits,
                'live_events_count' => count($feedEvents),
                'rolling_events_count' => count($rollingEvents),
                'unique_carriers' => count($carrierCounts),
            ],
            'top_apps' => $topApps,
            'carrier_dist' => $carrierDist,
            'top_hit_ranges' => $topHitRanges,
            'live_feed' => array_slice($feedEvents, 0, 50),
        ];
    }

    public function buildMasterRangeDirectory(bool $forceFresh = false): array
    {
        $activeRes = $this->fetchActiveRanges($forceFresh);
        $this->fetchGlobalBroadcast($forceFresh);

        $rollingEvents = Cache::get('v3rnet_rolling_broadcast', []);
        $seenDirectory = Cache::get('v3rnet_master_directory', []);

        $liveGeoByRange = [];
        foreach ($rollingEvents as $ev) {
            if (!empty($ev['range'])) {
                $liveGeoByRange[$ev['range']] = [
                    'country' => $ev['country'],
                    'operator' => $ev['operator'],
                ];
            }
        }

        $entries = [];
        if (is_array($seenDirectory)) {
            foreach ($seenDirectory as $oldItem) {
                if (empty($oldItem['range']) || empty($oldItem['service'])) {
                    continue;
                }
                $svcKey = strtoupper(trim((string) $oldItem['service']));
                $tagKey = trim((string) ($oldItem['tag'] ?? 'General')) ?: 'General';
                $canonKey = $svcKey . '|' . strtoupper(trim((string) $oldItem['range'])) . '|' . $tagKey;
                $oldItem['id'] = md5($canonKey);
                $entries[$canonKey] = $oldItem;
            }
        }

        $activeServiceRanges = [];

        // Merge live routes from /v1/active-ranges
        foreach ($activeRes['ranges'] as $route) {
            $svcUpper = strtoupper(trim($route['service'] ?: 'OTHER'));
            $svcLabel = in_array($svcUpper, ['VERIFY', 'AUTHMSG', 'TWVERIFY', 'IMO', 'PAYPAL', 'TINDER', 'OTHER'], true)
                ? $svcUpper
                : Str::title(strtolower($svcUpper));

            $tag = trim((string) ($route['tag'] ?? 'General')) ?: 'General';
            $key = $svcUpper . '|' . $route['range'] . '|' . $tag;
            $activeServiceRanges[$svcUpper . '|' . $route['range']] = true;
            $geo = $liveGeoByRange[$route['range']] ?? null;

            // Drop stale Live Feed duplicate if active-ranges now carries this service+range
            unset($entries[$svcUpper . '|' . $route['range'] . '|Live Feed']);

            $entries[$key] = [
                'id' => md5($key),
                'initial' => strtoupper(mb_substr($svcLabel, 0, 1)) ?: 'R',
                'service' => $svcLabel,
                'country' => $geo['country'] ?? $route['country'],
                'operator' => $geo['operator'] ?? $route['operator'],
                'range' => $route['range'],
                'tag' => $tag,
                'hits' => (int) $route['hits'],
                'source' => 'active-ranges',
            ];
        }

        // Merge routes discovered in /api/v1/global-broadcast only if not already in active-ranges
        foreach ($rollingEvents as $ev) {
            if (empty($ev['range'])) {
                continue;
            }
            $svcUpper = strtoupper(trim($ev['service'] ?: 'OTHER'));
            if (isset($activeServiceRanges[$svcUpper . '|' . $ev['range']])) {
                continue;
            }

            $svcLabel = in_array($svcUpper, ['VERIFY', 'AUTHMSG', 'TWVERIFY', 'IMO', 'PAYPAL', 'TINDER', 'OTHER'], true)
                ? $svcUpper
                : Str::title(strtolower($svcUpper));

            $key = $svcUpper . '|' . $ev['range'] . '|Live Feed';
            $prevHits = (int) ($entries[$key]['hits'] ?? 0);

            $entries[$key] = [
                'id' => md5($key),
                'initial' => strtoupper(mb_substr($svcLabel, 0, 1)) ?: 'R',
                'service' => $svcLabel,
                'country' => $ev['country'],
                'operator' => $ev['operator'],
                'range' => $ev['range'],
                'tag' => 'Live Feed',
                'hits' => max(1, $prevHits),
                'source' => 'global-broadcast',
            ];
        }

        // Cap & persist dynamic rolling directory (30 minutes)
        $list = array_values($entries);
        usort($list, fn ($a, $b) => $b['hits'] <=> $a['hits']);
        if (count($list) > 500) {
            $list = array_slice($list, 0, 500);
        }

        $rekeyed = [];
        foreach ($list as $item) {
            $k = strtoupper(trim($item['service'])) . '|' . $item['range'] . '|' . $item['tag'];
            $item['id'] = md5($k);
            $rekeyed[$k] = $item;
        }
        Cache::put('v3rnet_master_directory', $rekeyed, now()->addMinutes(30));

        return [
            'ok' => $activeRes['ok'],
            'synced_at' => now()->format('h:i:s A'),
            'count' => count($list),
            'ranges' => $list,
        ];
    }

    private function mergeIntoRollingDirectory(array $newEvents): void
    {
        if (empty($newEvents)) {
            return;
        }
        $existing = Cache::get('v3rnet_rolling_broadcast', []);
        if (!is_array($existing)) {
            $existing = [];
        }

        $byId = [];
        foreach (array_merge($newEvents, $existing) as $ev) {
            if (!empty($ev['id'])) {
                $byId[$ev['id']] = $ev;
            }
        }

        $merged = array_values($byId);
        usort($merged, fn ($a, $b) => ($b['time_sec'] ?? 0) <=> ($a['time_sec'] ?? 0));
        $merged = array_slice($merged, 0, 150);

        Cache::put('v3rnet_rolling_broadcast', $merged, now()->addMinutes(30));
    }

    private function normalizeNumberToRange(string $rawNumber): string
    {
        $clean = ltrim(strtoupper(preg_replace('/\s+/', '', $rawNumber) ?? ''), '+');
        if (preg_match('/^(\d+)/', $clean, $m)) {
            $digits = $m[1];
            if (strlen($digits) >= 6) {
                return substr($digits, 0, 6) . 'XXX';
            }
            if (strlen($digits) >= 4) {
                return $digits . 'XXX';
            }
        }

        return $clean;
    }

    private function resolveGeoFromRange(string $range): array
    {
        $digits = preg_replace('/[^0-9]/', '', $range) ?? '';
        foreach (self::PREFIX_GEO_MAP as $prefix => $geo) {
            if (str_starts_with($digits, (string) $prefix)) {
                return $geo;
            }
        }

        return ['International', 'Mobile Carrier', 'un'];
    }
}
