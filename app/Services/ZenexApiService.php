<?php

namespace App\Services;

use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Support\GachaProbeLedger;
use Carbon\Carbon;
use Illuminate\Http\Client\Pool;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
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
        '1868' => ['Trinidad & Tobago', 'Digicel / Others', 'TT'],
        '380' => ['Ukraine', 'UkrTelekom / Lycamobile', 'UA'],
        '374' => ['Armenia', 'Team / Ucom / Viva', 'AM'],
        '373' => ['Moldova', 'Orange / Moldcell', 'MD'],
        '291' => ['Eritrea', 'EriTel', 'ER'],
        '266' => ['Lesotho', 'Vodacom / Econet', 'LS'],
        '265' => ['Malawi', 'Airtel / TNM', 'MW'],
        '263' => ['Zimbabwe', 'Econet / NetOne', 'ZW'],
        '260' => ['Zambia', 'MTN / Airtel', 'ZM'],
        '258' => ['Mozambique', 'Movitel / Vodacom', 'MZ'],
        '256' => ['Uganda', 'MTN / Airtel', 'UG'],
        '251' => ['Ethiopia', 'Ethio Telecom', 'ET'],
        '250' => ['Rwanda', 'MTN / Airtel', 'RW'],
        '229' => ['Benin', 'MTN / Moov', 'BJ'],
        '226' => ['Burkina Faso', 'Orange / Moov', 'BF'],
        '225' => ['Ivory Coast', 'Moov / Orange / MTN', 'CI'],
        '221' => ['Senegal', 'Orange / Free', 'SN'],
        '216' => ['Tunisia', 'Ooredoo / Tunisie Telecom', 'TN'],
        '998' => ['Uzbekistan', 'Uzmobile / Beeline / UMS', 'UZ'],
        '996' => ['Kyrgyzstan', 'Nur Telecom / Megacom', 'KG'],
        '995' => ['Georgia', 'Magti / Silknet', 'GE'],
        '994' => ['Azerbaijan', 'Azercell / Bakcell', 'AZ'],
        '992' => ['Tajikistan', 'Tcell / Babilon-M', 'TJ'],
        '961' => ['Lebanon', 'Alfa / touch', 'LB'],
        '855' => ['Cambodia', 'CELLCARD / Smart', 'KH'],
        '84' => ['Vietnam', 'Viettel / Mobifone', 'VN'],
        '91' => ['India', 'Jio / Airtel', 'IN'],
        '90' => ['Turkey', 'Turkcell / Vodafone', 'TR'],
        '63' => ['Philippines', 'Globe / Smart', 'PH'],
        '40' => ['Romania', 'Orange / Vodafone', 'RO'],
        '48' => ['Poland', 'Orange / Play / Plus', 'PL'],
        '34' => ['Spain', 'Movistar / Orange', 'ES'],
        '33' => ['France', 'Orange / SFR / Free', 'FR'],
        '261' => ['Madagascar', 'Telma / Orange', 'MG'],
        '254' => ['Kenya', 'Safaricom', 'KE'],
        '255' => ['Tanzania', 'Mobtel / Vodacom', 'TZ'],
        '880' => ['Bangladesh', 'Grameenphone / Banglalink', 'BD'],
        '235' => ['Chad', 'Moov (Millicom) / Airtel', 'TD'],
        '234' => ['Nigeria', 'MTN / Airtel', 'NG'],
        '232' => ['Sierra Leone', 'Airtel (Orange)', 'SL'],
        '228' => ['Togo', 'Togocell / Moov', 'TG'],
        '227' => ['Niger', 'Sahelcom / Airtel', 'NE'],
        '224' => ['Guinea', 'MTN / Orange', 'GN'],
        '223' => ['Mali', 'Orange / Malitel', 'ML'],
        '249' => ['Sudan', 'Zain', 'SD'],
        '236' => ['Central African Rep', 'Orange / Telecel', 'CF'],
        '212' => ['Morocco', 'Orange / Inwi / IAM', 'MA'],
        '213' => ['Algeria', 'Optimum (Orascom) / Djezzy', 'DZ'],
        '508' => ['St Pierre & Miquelon', 'Mobile', 'PM'],
        '504' => ['Honduras', 'Celtel (Tigo)', 'HN'],
        '591' => ['Bolivia', 'Telcel (Tigo) / Entel', 'BO'],
        '593' => ['Ecuador', 'Allegro / Claro', 'EC'],
        '598' => ['Uruguay', 'Movistar / Antel', 'UY'],
        '964' => ['Iraq', 'Asia Cell / Zain', 'IQ'],
        '965' => ['Kuwait', 'Wataniya / Zain', 'KW'],
        '968' => ['Oman', 'Omantel / Ooredoo', 'OM'],
        '960' => ['Maldives', 'Dhiraagu / Ooredoo', 'MV'],
        '977' => ['Nepal', 'Ncell (SPICE) / NT', 'NP'],
        '375' => ['Belarus', 'MTS / A1 / life:)', 'BY'],
        '243' => ['DR Congo', 'Vodacom / Airtel / Orange', 'CD'],
        '237' => ['Cameroon', 'MTN / Orange', 'CM'],
        '95' => ['Myanmar', 'Telenor (ATOM) / MPT', 'MM'],
        '92' => ['Pakistan', 'Jazz / Telenor / Zong', 'PK'],
        '66' => ['Thailand', 'AIS / TrueMove', 'TH'],
        '62' => ['Indonesia', 'Axis / Exelcom / Indosat', 'ID'],
        '60' => ['Malaysia', 'Maxis / Celcom', 'MY'],
        '58' => ['Venezuela', 'Digitel / Movistar', 'VE'],
        '51' => ['Peru', 'Claro / Movistar', 'PE'],
        '49' => ['Germany', 'O2 / T-Mobile / Vodafone D2', 'DE'],
        '45' => ['Denmark', 'TDC / Telenor / HI3G', 'DK'],
        '44' => ['United Kingdom', 'EE / Vodafone / O2', 'GB'],
        '39' => ['Italy', 'TIM / Vodafone', 'IT'],
        '20' => ['Egypt', 'Etisalat / Vodafone', 'EG'],
        '7' => ['Russia / Kazakhstan', 'MTS / Beeline', 'RU'],
        '1' => ['USA / Canada', 'Mobile Carrier', 'US'],
    ];

    private const COUNTRY_NAME_ISO_MAP = [
        'ivory coast' => 'CI',
        "cote d'ivoire" => 'CI',
        'armenia' => 'AM',
        'eritrea' => 'ER',
        'lesotho' => 'LS',
        'mozambique' => 'MZ',
        'lebanon' => 'LB',
        'malawi' => 'MW',
        'zambia' => 'ZM',
        'burkina faso' => 'BF',
        'benin' => 'BJ',
        'rwanda' => 'RW',
        'morocco' => 'MA',
        'chad' => 'TD',
        'madagascar' => 'MG',
        'ukraine' => 'UA',
        'zimbabwe' => 'ZW',
        'uzbekistan' => 'UZ',
        'kyrgyzstan' => 'KG',
        'tajikistan' => 'TJ',
        'cambodia' => 'KH',
        'kenya' => 'KE',
        'tanzania' => 'TZ',
        'bangladesh' => 'BD',
        'nigeria' => 'NG',
        'sierra leone' => 'SL',
        'togo' => 'TG',
        'niger' => 'NE',
        'guinea' => 'GN',
        'mali' => 'ML',
        'sudan' => 'SD',
        'central african rep' => 'CF',
        'central african republic' => 'CF',
        'algeria' => 'DZ',
        'honduras' => 'HN',
        'bolivia' => 'BO',
        'ecuador' => 'EC',
        'uruguay' => 'UY',
        'iraq' => 'IQ',
        'kuwait' => 'KW',
        'oman' => 'OM',
        'maldives' => 'MV',
        'nepal' => 'NP',
        'belarus' => 'BY',
        'dr congo' => 'CD',
        'congo' => 'CD',
        'cameroon' => 'CM',
        'myanmar' => 'MM',
        'pakistan' => 'PK',
        'thailand' => 'TH',
        'indonesia' => 'ID',
        'malaysia' => 'MY',
        'venezuela' => 'VE',
        'peru' => 'PE',
        'germany' => 'DE',
        'denmark' => 'DK',
        'united kingdom' => 'GB',
        'uk' => 'GB',
        'italy' => 'IT',
        'egypt' => 'EG',
        'russia' => 'RU',
        'russia / kazakhstan' => 'RU',
        'kazakhstan' => 'KZ',
        'usa' => 'US',
        'united states' => 'US',
        'usa / canada' => 'US',
        'canada' => 'CA',
        'trinidad & tobago' => 'TT',
        'trinidad and tobago' => 'TT',
        'st pierre & miquelon' => 'PM',
        'philippines' => 'PH',
        'vietnam' => 'VN',
        'india' => 'IN',
        'brazil' => 'BR',
        'mexico' => 'MX',
        'colombia' => 'CO',
        'argentina' => 'AR',
        'chile' => 'CL',
        'south africa' => 'ZA',
        'ghana' => 'GH',
        'senegal' => 'SN',
        'ethiopia' => 'ET',
        'uganda' => 'UG',
        'tunisia' => 'TN',
        'saudi arabia' => 'SA',
        'united arab emirates' => 'AE',
        'turkey' => 'TR',
        'poland' => 'PL',
        'france' => 'FR',
        'spain' => 'ES',
        'netherlands' => 'NL',
        'romania' => 'RO',
        'bulgaria' => 'BG',
        'serbia' => 'RS',
        'azerbaijan' => 'AZ',
        'georgia' => 'GE',
        'moldova' => 'MD',
        'china' => 'CN',
        'hong kong' => 'HK',
        'taiwan' => 'TW',
        'japan' => 'JP',
        'south korea' => 'KR',
        'singapore' => 'SG',
        'australia' => 'AU',
    ];

    public function __construct()
    {
        $this->apiKey = (string) config('services.zenex.api_key', '');
        $this->coreUrl = rtrim((string) config('services.zenex.core_url', ''), '/');
        $this->webUrl = rtrim((string) config('services.zenex.web_url', ''), '/');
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

        if ($this->apiKey === '' || $this->coreUrl === '') {
            return [
                'ok' => false,
                'status' => 503,
                'message' => 'Upstream gateway is not configured.',
                'data' => null,
            ];
        }

        try {
            $resp = Http::withHeaders([
                'mapikey' => $this->apiKey,
                'Accept' => 'application/json',
            ])->connectTimeout(2)->timeout(4.5)->post("{$this->coreUrl}/v1/getnum", [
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
            Log::warning('V3RNET provisionNumber upstream failure', ['error' => $e->getMessage()]);
            return [
                'ok' => false,
                'status' => 502,
                'message' => 'Upstream engine connection timeout. Please try again.',
                'data' => null,
            ];
        }
    }

    public function provisionNumberForUser(int $userId, string $range, bool $isNational = false, bool $removePlus = false): array
    {
        $cleanRange = trim($range);
        if ($cleanRange === '') {
            return $this->provisionNumber($cleanRange, $isNational, $removePlus);
        }

        $targetDigits = preg_replace('/\D+/', '', $cleanRange) ?? '';
        $isExactPhoneTarget = ! str_contains(strtoupper($cleanRange), 'X') && strlen($targetDigits) >= 8;

        $res = $this->provisionWithSmartWildcard($cleanRange, $isNational, $removePlus);

        if ($res['ok'] && !empty($res['data'])) {
            $d = $res['data'];
            $rawNumber = (string) ($d['full_number'] ?? $d['number'] ?? $d['copy'] ?? '');
            $digits = preg_replace('/\D+/', '', $rawNumber) ?? '';
            $country = trim((string) ($d['country'] ?? 'Unknown')) ?: 'Unknown';
            $operator = trim((string) ($d['operator'] ?? 'Unknown')) ?: 'Unknown';
            $iso = trim((string) ($d['iso'] ?? '')) ?: $this->resolveIsoFromCountryAndRange($country, $cleanRange);

            $record = UserNumber::create([
                'user_id' => $userId,
                'range_used' => $cleanRange,
                'number' => $digits !== '' ? $digits : $cleanRange,
                'full_number' => (string) ($d['full_number'] ?? $d['number'] ?? $rawNumber),
                'copy_value' => (string) ($d['copy'] ?? $d['number'] ?? $d['full_number'] ?? $rawNumber),
                'country' => $country,
                'operator' => $operator,
                'iso' => $iso,
                'status' => 'pending',
                'requested_at' => now(),
            ]);

            if ($isExactPhoneTarget && $digits !== '' && $digits !== $targetDigits) {
                GachaProbeLedger::record(
                    $targetDigits,
                    $userId,
                    'out_of_stock',
                    'Target exact number unavailable (wildcard fallback provisioned another number)'
                );
            } else {
                Cache::forget('v3r_ext_global_gacha_v2');
            }

            $res['queue_item'] = $this->formatUserNumber($record, []);
        } else {
            // Do NOT persist Out of stock / Invalid Range / Route Unavailable into the live OTP queue log;
            // HOWEVER, DO record exact phone-number probes into GachaProbeLedger so Extractor Archives marks them as Already Gacha'd!
            if (
                $isExactPhoneTarget &&
                ! GachaProbeLedger::isTransientOrRateLimit(
                    (int) ($res['status'] ?? 0),
                    (string) ($res['message'] ?? '')
                )
            ) {
                $reasonKind = GachaProbeLedger::classifyFailureReason((string) ($res['message'] ?? ''));
                GachaProbeLedger::record(
                    $targetDigits,
                    $userId,
                    $reasonKind,
                    (string) ($res['message'] ?? '')
                );
                $res['probed_digits'] = $targetDigits;
                $res['probed_reason'] = $reasonKind;
            }

            $res['skip_queue'] = true;
            $res['range_used'] = $cleanRange;
        }

        return $res;
    }

    /**
     * Probes multiple candidate ranges concurrently in a single HTTP pool round-trip.
     *
     * @param  array<int, string>  $candidates
     */
    protected function provisionParallelCandidates(array $candidates, bool $isNational, bool $removePlus): ?array
    {
        if (empty($candidates) || $this->apiKey === '' || $this->coreUrl === '') {
            return null;
        }

        try {
            $responses = Http::pool(function (Pool $pool) use ($candidates, $isNational, $removePlus) {
                $reqs = [];
                foreach ($candidates as $idx => $cand) {
                    $reqs[] = $pool->as('c' . $idx)
                        ->withHeaders([
                            'mapikey' => $this->apiKey,
                            'Accept' => 'application/json',
                        ])
                        ->connectTimeout(2)
                        ->timeout(4)
                        ->post("{$this->coreUrl}/v1/getnum", [
                            'range' => $cand,
                            'is_national' => $isNational,
                            'remove_plus' => $removePlus,
                        ]);
                }
                return $reqs;
            });

            $lastFailure = null;
            foreach ($candidates as $idx => $cand) {
                $resp = $responses['c' . $idx] ?? null;
                if (! ($resp instanceof \Illuminate\Http\Client\Response)) {
                    continue;
                }
                $json = $resp->json() ?? [];
                $ok = $resp->successful() && ! empty($json['data']);
                $rawMsg = (string) ($json['message'] ?? ($ok ? 'Virtual number provisioned successfully' : 'Failed to provision number'));
                $formatted = [
                    'ok' => $ok,
                    'status' => $resp->status(),
                    'message' => $this->maskUpstreamBranding($rawMsg),
                    'data' => $json['data'] ?? null,
                    'meta' => $json['meta'] ?? ['code' => $resp->status(), 'status' => $ok ? 'success' : 'error'],
                ];
                if ($ok) {
                    return $formatted;
                }
                $lastFailure = $formatted;
            }

            return $lastFailure;
        } catch (\Throwable $e) {
            Log::warning('V3RNET parallel wildcard probe warning', ['error' => $e->getMessage()]);
            return null;
        }
    }

    /**
     * Supports middle/single 'X' pattern masks (e.g. 960999999X99) and partial numeric prefixes
     * (e.g. 960999999 -> fallback 960999999XXX) when the raw input is rejected as Invalid Range.
     * Exact full phone numbers (>=10 digits) return immediately after 1 call without cascading retries.
     */
    protected function provisionWithSmartWildcard(string $cleanRange, bool $isNational, bool $removePlus): array
    {
        $normalized = ltrim($cleanRange, '+');

        // Case 1: Single 'X' wildcard in the middle or end (e.g. 960999999X99)
        if (substr_count(strtoupper($normalized), 'X') === 1 && !str_ends_with(strtoupper($normalized), 'XXX')) {
            // Try raw first in case upstream handles it natively
            $firstTry = $this->provisionNumber($cleanRange, $isNational, $removePlus);
            if ($firstTry['ok'] && !empty($firstTry['data'])) {
                return $firstTry;
            }

            $digits = range(0, 9);
            shuffle($digits);
            $picked = array_slice($digits, 0, 5);

            // Probe 1st candidate immediately; if needed, probe remaining 4 concurrently in 1 parallel pool
            $firstCand = preg_replace('/x/i', (string) $picked[0], $cleanRange, 1) ?? $cleanRange;
            $probe1 = $this->provisionNumber($firstCand, $isNational, $removePlus);
            if ($probe1['ok'] && !empty($probe1['data'])) {
                return $probe1;
            }
            if ((int) ($probe1['status'] ?? 0) === 429) {
                return $probe1;
            }

            $parallelCands = [];
            foreach (array_slice($picked, 1) as $digit) {
                $parallelCands[] = preg_replace('/x/i', (string) $digit, $cleanRange, 1) ?? $cleanRange;
            }
            $poolRes = $this->provisionParallelCandidates($parallelCands, $isNational, $removePlus);
            if ($poolRes !== null) {
                return $poolRes;
            }

            return $probe1;
        }

        // Default direct request
        $res = $this->provisionNumber($cleanRange, $isNational, $removePlus);
        if ($res['ok'] && !empty($res['data'])) {
            return $res;
        }

        // Case 2: Short/partial numeric prefixes (4-9 digits without 'XXX') rejected as Invalid Range.
        // Never cascade on >=10-digit exact full phone numbers or simple 'Out of stock' responses!
        $msgLower = strtolower((string) ($res['message'] ?? ''));
        if (
            preg_match('/^\+?\d{4,9}$/', $cleanRange)
            && (str_contains($msgLower, 'invalid') || str_contains($msgLower, 'range'))
            && !str_contains($msgLower, 'out of stock')
        ) {
            // Try appending 'XXX' range wildcard first
            $fallback = $this->provisionNumber($cleanRange . 'XXX', $isNational, $removePlus);
            if ($fallback['ok'] && !empty($fallback['data'])) {
                return $fallback;
            }

            // If 8-9 digits (likely missing 1 trailing digit, e.g. 960999999), probe 4 random trailing digits concurrently
            $digitsOnly = ltrim($cleanRange, '+');
            if (strlen($digitsOnly) >= 8 && (int) ($fallback['status'] ?? 0) !== 429) {
                $pool = range(0, 9);
                shuffle($pool);
                $parallelCands = array_map(
                    static fn (int $d): string => $cleanRange . $d,
                    array_slice($pool, 0, 4)
                );
                $poolRes = $this->provisionParallelCandidates($parallelCands, $isNational, $removePlus);
                if ($poolRes !== null && $poolRes['ok'] && !empty($poolRes['data'])) {
                    return $poolRes;
                }
            }
        }

        return $res;
    }

    public function resolveUserTimezone(?string $tz): string
    {
        $candidate = trim((string) $tz);
        if ($candidate !== '' && in_array($candidate, timezone_identifiers_list(), true)) {
            return $candidate;
        }
        return 'Asia/Jakarta';
    }

    public function getUserQueueAndOtps(
        int $userId,
        bool $cacheOnly = false,
        ?string $date = null,
        ?string $tz = null,
        bool $isAdmin = false
    ): array {
        $timezone = $this->resolveUserTimezone($tz);
        $nowLocal = Carbon::now($timezone);
        $todayDate = $nowLocal->format('Y-m-d');

        $selectedDate = $todayDate;
        if (is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}$/', trim($date))) {
            $candidate = trim($date);
            if ($candidate <= $todayDate) {
                $selectedDate = $candidate;
            }
        }

        $selectedCarbon = Carbon::createFromFormat('Y-m-d', $selectedDate, $timezone);
        $isToday = $selectedDate === $todayDate;
        $dayStartUtc = $selectedCarbon->copy()->startOfDay()->utc();
        $dayEndUtc = $selectedCarbon->copy()->endOfDay()->utc();
        $dayStartStr = $dayStartUtc->format('Y-m-d H:i:s');
        $dayEndStr = $dayEndUtc->format('Y-m-d H:i:s');

        $syncMeta = ($cacheOnly || !$isToday)
            ? ['ok' => true, 'status' => 200, 'message' => 'Loaded from MySQL history']
            : $this->syncUpstreamOtpsToOwners();

        $cutoff = now()->subMinutes(20);

        // Ensure any expired pending numbers from before midnight are marked failed cleanly
        if ($isToday) {
            UserNumber::where('user_id', $userId)
                ->where('is_cleared', false)
                ->where('status', 'pending')
                ->where('requested_at', '<', $cutoff)
                ->whereDoesntHave('otps', static fn ($oq) => $oq->where('is_cleared', false))
                ->update([
                    'status' => 'failed',
                    'error_reason' => 'OTP Timeout (>20m)',
                ]);
        }

        $numbers = UserNumber::where('user_id', $userId)
            ->where('is_cleared', false)
            ->where(function ($q) use ($dayStartUtc, $dayEndUtc, $dayStartStr, $dayEndStr, $isToday, $cutoff) {
                $q->whereBetween('requested_at', [$dayStartUtc, $dayEndUtc]);
                if ($isToday) {
                    // Keep active standby (pending < 20m) numbers from just before 00:00 visible until OTP arrives or timeout
                    $q->orWhere(function ($q2) use ($dayStartUtc, $cutoff) {
                        $q2->where('status', 'pending')
                            ->where('requested_at', '<', $dayStartUtc)
                            ->where('requested_at', '>=', $cutoff);
                    })->orWhereHas('otps', static function ($oq) use ($dayStartStr, $dayEndStr) {
                        $oq->where('is_cleared', false)
                            ->whereBetween('otp_created_at', [$dayStartStr, $dayEndStr]);
                    });
                }
            })
            ->with(['otps' => static function ($q) use ($userId) {
                $q->where('user_id', $userId)
                    ->where('is_cleared', false)
                    ->orderByDesc('otp_created_at')
                    ->orderByDesc('id');
            }])
            ->orderByDesc('requested_at')
            ->orderByDesc('id')
            ->limit(200)
            ->get();

        // Timeout any pending request older than 20 minutes without an OTP
        foreach ($numbers as $numRow) {
            if ($numRow->status === 'pending' && $numRow->otps->isEmpty() && $numRow->requested_at && $numRow->requested_at->lt($cutoff)) {
                $numRow->status = 'failed';
                $numRow->error_reason = $numRow->error_reason ?: 'OTP Timeout (>20m)';
                $numRow->save();
            }
        }

        // Archived previous days hide failed entries for non-admin users, but keep active standby pending & successful numbers
        $visibleNumbers = (!$isToday && !$isAdmin)
            ? $numbers->filter(static fn (UserNumber $n) => $n->status === 'success' || $n->status === 'pending' || $n->otps->isNotEmpty())->values()
            : $numbers;

        $queue = $visibleNumbers->map(function (UserNumber $n) {
            $otpList = $n->otps->map(fn (UserOtp $o) => $this->formatUserOtp($o))->values()->all();
            return $this->formatUserNumber($n, $otpList);
        })->values()->all();

        $otps = UserOtp::where('user_id', $userId)
            ->where('is_cleared', false)
            ->where(function ($q) use ($dayStartStr, $dayEndStr, $dayStartUtc, $dayEndUtc) {
                $q->whereBetween('otp_created_at', [$dayStartStr, $dayEndStr])
                    ->orWhereBetween('created_at', [$dayStartUtc, $dayEndUtc]);
            })
            ->orderByDesc('otp_created_at')
            ->orderByDesc('id')
            ->limit(300)
            ->get()
            ->map(fn (UserOtp $o) => $this->formatUserOtp($o))
            ->values()
            ->all();

        return [
            'ok' => $syncMeta['ok'] || !empty($otps) || !empty($queue),
            'status' => $syncMeta['status'],
            'message' => $syncMeta['message'],
            'queue' => $queue,
            'otps' => $otps,
            'fetched_at' => Carbon::now($timezone)->format('H:i:s'),
            'archive' => [
                'selected_date' => $selectedDate,
                'today_date' => $todayDate,
                'is_today' => $isToday,
                'prev_date' => $selectedCarbon->copy()->subDay()->format('Y-m-d'),
                'next_date' => $isToday ? null : $selectedCarbon->copy()->addDay()->format('Y-m-d'),
                'display_label' => $isToday
                    ? 'Today, ' . $selectedCarbon->format('j M Y')
                    : $selectedCarbon->format('j M Y'),
                'timezone' => $timezone,
            ],
        ];
    }

    public function exportUserOtpsTxt(int $userId, ?string $date = null, ?string $tz = null): array
    {
        $timezone = $this->resolveUserTimezone($tz);
        $todayDate = Carbon::now($timezone)->format('Y-m-d');
        $selectedDate = (is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}$/', trim($date)) && trim($date) <= $todayDate)
            ? trim($date)
            : $todayDate;

        $selectedCarbon = Carbon::createFromFormat('Y-m-d', $selectedDate, $timezone);
        $dayStartUtc = $selectedCarbon->copy()->startOfDay()->utc();
        $dayEndUtc = $selectedCarbon->copy()->endOfDay()->utc();

        $numbers = UserNumber::where('user_id', $userId)
            ->where('is_cleared', false)
            ->whereBetween('requested_at', [$dayStartUtc, $dayEndUtc])
            ->with(['otps' => static function ($q) use ($userId) {
                $q->where('user_id', $userId)
                    ->where('is_cleared', false)
                    ->orderBy('otp_created_at')
                    ->orderBy('id');
            }])
            ->orderBy('requested_at')
            ->orderBy('id')
            ->get();

        $lines = [];
        foreach ($numbers as $numRow) {
            $numStr = trim((string) ($numRow->full_number ?: $numRow->number));
            if ($numRow->otps->isEmpty()) {
                continue;
            }
            foreach ($numRow->otps as $otpRow) {
                $otpVal = trim((string) ($otpRow->extracted_code ?: $otpRow->otp));
                if ($numStr !== '' && $otpVal !== '') {
                    $lines[] = "{$numStr} | } {$otpVal}";
                }
            }
        }

        return [
            'filename' => "v3rnet-logs-{$selectedDate}.txt",
            'content' => empty($lines) ? '' : (implode("\n", $lines) . "\n"),
        ];
    }

    public function syncUpstreamOtpsIfDue(): array
    {
        return $this->syncUpstreamOtpsToOwners();
    }

    private function syncUpstreamOtpsToOwners(): array
    {
        $recentMeta = Cache::get('v3rnet_upstream_otp_sync_meta');
        if (is_array($recentMeta)) {
            return $recentMeta;
        }

        $ok = false;
        $status = 200;
        $message = 'Synced live SMS records';
        $inBackoff = Cache::has('v3rnet_otps_backoff');

        if (!$inBackoff && $this->apiKey !== '' && $this->coreUrl !== '') {
            try {
                $resp = Http::withHeaders([
                    'mapikey' => $this->apiKey,
                    'Accept' => 'application/json',
                ])->connectTimeout(2)->timeout(4)->get("{$this->coreUrl}/v1/numsuccess/info");

                $status = $resp->status();
                $ok = $resp->successful();
                $json = $resp->json() ?? [];
                $message = $this->maskUpstreamBranding((string) ($json['message'] ?? 'Live SMS records synced'));
                $rawOtps = $json['data']['otps'] ?? $json['data'] ?? [];
                if (!is_array($rawOtps)) {
                    $rawOtps = [];
                }

                if ($ok) {
                    foreach ($rawOtps as $item) {
                        if (!is_array($item)) {
                            continue;
                        }
                        $digits = preg_replace('/\D+/', '', (string) ($item['number'] ?? '')) ?? '';
                        if ($digits === '') {
                            continue;
                        }

                        $msg = $this->maskUpstreamBranding((string) ($item['otp'] ?? $item['message'] ?? ''));
                        $code = $this->extractOtpCode($msg);
                        $nid = $this->maskNid((string) ($item['nid'] ?? $item['id'] ?? ''));
                        $otpCreatedAt = (string) ($item['created_at'] ?? now()->format('Y-m-d H:i:s'));

                        $ownerNumber = $this->resolveOtpOwnerNumber($digits, $otpCreatedAt);
                        if (!$ownerNumber) {
                            // Never leak unowned / external CLI numbers into any web user's history
                            continue;
                        }

                        $dedupKey = $nid !== ''
                            ? 'nid:' . $nid
                            : 'num:' . $digits . '|code:' . ($code !== '' ? $code : md5($msg));

                        $otpRecord = UserOtp::firstOrCreate(
                            [
                                'user_id' => $ownerNumber->user_id,
                                'dedup_key' => $dedupKey,
                            ],
                            [
                                'user_number_id' => $ownerNumber->id,
                                'nid' => $nid,
                                'number' => $digits,
                                'otp' => $msg,
                                'extracted_code' => $code,
                                'country' => (string) ($item['country'] ?? $ownerNumber->country ?: 'Unknown'),
                                'operator' => (string) ($item['operator'] ?? $ownerNumber->operator ?: 'Unknown'),
                                'otp_created_at' => $otpCreatedAt,
                                'is_read' => false,
                                'is_cleared' => false,
                            ]
                        );

                        if ($ownerNumber->status !== 'success') {
                            $ownerNumber->status = 'success';
                            $ownerNumber->error_reason = null;
                            $ownerNumber->save();
                        }
                        if ($otpRecord->user_number_id === null) {
                            $otpRecord->user_number_id = $ownerNumber->id;
                            $otpRecord->save();
                        }
                    }
                } else {
                    Cache::put('v3rnet_otps_backoff', true, now()->addSeconds(15));
                }
            } catch (\Throwable $e) {
                Log::warning('V3RNET syncUpstreamOtps upstream failure', ['error' => $e->getMessage()]);
                Cache::put('v3rnet_otps_backoff', true, now()->addSeconds(15));
                $status = 502;
                $message = 'Serving local database records (upstream busy)';
            }
        }

        $meta = [
            'ok' => $ok,
            'status' => $status,
            'message' => $this->maskUpstreamBranding($message),
        ];
        Cache::put('v3rnet_upstream_otp_sync_meta', $meta, now()->addSeconds(2));
        return $meta;
    }

    private function resolveOtpOwnerNumber(string $digits, string $otpCreatedAt): ?UserNumber
    {
        try {
            $otpCarbon = Carbon::parse($otpCreatedAt, 'UTC');
        } catch (\Throwable) {
            $otpCarbon = now();
        }
        $skewCutoff = $otpCarbon->copy()->addMinutes(5);

        $exact = UserNumber::where('number', $digits)
            ->where('status', '!=', 'failed')
            ->where('is_cleared', false)
            ->where('requested_at', '<=', $skewCutoff)
            ->orderByDesc('requested_at')
            ->orderByDesc('id')
            ->first();

        if ($exact) {
            return $exact;
        }

        if (strlen($digits) >= 8) {
            $tail8 = substr($digits, -8);
            return UserNumber::where('number', 'like', '%' . $tail8)
                ->where('status', '!=', 'failed')
                ->where('is_cleared', false)
                ->where('requested_at', '<=', $skewCutoff)
                ->orderByDesc('requested_at')
                ->orderByDesc('id')
                ->first();
        }

        return null;
    }

    private function formatUserNumber(UserNumber $n, array $otpRecords): array
    {
        return [
            'id' => (string) $n->id,
            'db_id' => $n->id,
            'copy' => $n->copy_value,
            'country' => $n->country,
            'full_number' => $n->full_number,
            'iso' => $n->iso ?: '',
            'number' => $n->number,
            'operator' => $n->operator,
            'status' => $n->status,
            'error_reason' => $n->error_reason ?: null,
            'range_used' => $n->range_used,
            'requested_at' => $n->requested_at ? $n->requested_at->format('Y-m-d H:i:s') : '',
            'requested_at_iso' => $n->requested_at ? $n->requested_at->copy()->utc()->toIso8601String() : '',
            'requested_ts' => $n->requested_at ? ($n->requested_at->getTimestamp() * 1000) : 0,
            'otp_records' => $otpRecords,
        ];
    }

    private function formatUserOtp(UserOtp $o): array
    {
        $iso = '';
        $tsMs = 0;
        $rawCreated = trim((string) $o->otp_created_at);
        if ($rawCreated !== '') {
            try {
                $parsed = Carbon::parse($rawCreated, 'UTC');
                $iso = $parsed->toIso8601String();
                $tsMs = $parsed->getTimestamp() * 1000;
            } catch (\Throwable) {
                $iso = '';
            }
        }

        return [
            'id' => $o->id,
            'nid' => $this->maskNid($o->nid),
            'number' => $o->number,
            'otp' => $o->otp,
            'extracted_code' => $o->extracted_code,
            'country' => $o->country,
            'operator' => $o->operator,
            'created_at' => $o->otp_created_at,
            'created_at_iso' => $iso,
            'created_ts' => $tsMs,
            'is_read' => (bool) $o->is_read,
        ];
    }

    public function fetchOtps(bool $cacheOnly = false): array
    {
        $cachedResult = Cache::get('v3rnet_otps_last_payload');
        if ($cacheOnly && is_array($cachedResult) && !empty($cachedResult['otps'])) {
            return $cachedResult;
        }

        $freshPayload = Cache::get('v3rnet_otps_fresh_payload');
        if (is_array($freshPayload)) {
            return $freshPayload;
        }

        $liveOtps = [];
        $ok = false;
        $status = 200;
        $message = 'Live SMS records loaded from cache';
        $inBackoff = Cache::has('v3rnet_otps_backoff');

        if (!$inBackoff && $this->apiKey !== '' && $this->coreUrl !== '') {
            try {
                $resp = Http::withHeaders([
                    'mapikey' => $this->apiKey,
                    'Accept' => 'application/json',
                ])->connectTimeout(2)->timeout(4)->get("{$this->coreUrl}/v1/numsuccess/info");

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

                if (!$ok) {
                    Cache::put('v3rnet_otps_backoff', true, now()->addSeconds(15));
                }
            } catch (\Throwable $e) {
                Log::warning('V3RNET fetchOtps upstream failure', ['error' => $e->getMessage()]);
                Cache::put('v3rnet_otps_backoff', true, now()->addSeconds(15));
                $status = 502;
                $message = 'Live SMS records served from rolling cache';
            }
        }

        $mergedOtps = $this->mergeIntoRollingOtps($liveOtps, $this->loadOtpsFromLocalHistory());

        $payload = [
            'ok' => $ok || !empty($mergedOtps),
            'status' => $status,
            'message' => $this->maskUpstreamBranding($message),
            'otps' => $mergedOtps,
            'fetched_at' => now()->format('h:i:s A'),
        ];

        Cache::put('v3rnet_otps_fresh_payload', $payload, now()->addSeconds(2));
        Cache::put('v3rnet_otps_last_payload', $payload, now()->addHours(24));

        return $payload;
    }

    public function maskUpstreamBranding(string $text): string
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

    public function maskNid(string $nid): string
    {
        $clean = trim($nid);
        if ($clean === '') {
            return '';
        }
        return (string) preg_replace('/^ZX_/i', 'V3R_', $clean);
    }

    public function extractOtpCode(string $msg): ?string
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

        $mtime = @filemtime($logPath) ?: 0;
        $cacheKey = 'v3rnet_local_history_parsed_v1';
        $cached = Cache::get($cacheKey);
        if (is_array($cached) && ($cached['mtime'] ?? -1) === $mtime) {
            return $cached['items'] ?? [];
        }

        $fp = @fopen($logPath, 'rb');
        if (!$fp) {
            return [];
        }

        $size = @filesize($logPath) ?: 0;
        $readBytes = min($size, 65536);
        if ($readBytes > 0 && $size > $readBytes) {
            fseek($fp, -$readBytes, SEEK_END);
        }
        $chunk = $readBytes > 0 ? (fread($fp, $readBytes) ?: '') : '';
        fclose($fp);

        $lines = preg_split('/\r\n|\n|\r/', $chunk) ?: [];
        if ($size > $readBytes && count($lines) > 1) {
            array_shift($lines);
        }

        $recent = array_slice(array_filter($lines, static fn ($l) => trim($l) !== ''), -300);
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

        $items = array_reverse($recovered);
        Cache::put($cacheKey, ['mtime' => $mtime, 'items' => $items], now()->addMinutes(5));
        return $items;
    }

    private function allowForceRefresh(): bool
    {
        if (Cache::has('v3rnet_force_refresh_cooldown')) {
            return false;
        }
        Cache::put('v3rnet_force_refresh_cooldown', true, now()->addSeconds(8));
        return true;
    }

    /**
     * Fetch active-ranges & global-broadcast concurrently with short timeouts + stale fallback
     * so single-worker servers never stall for 12-24 seconds.
     */
    private function getSyncedFeeds(bool $forceFresh = false): array
    {
        $rangesFresh = Cache::get('v3rnet_active_ranges');
        $broadcastFresh = Cache::get('v3rnet_global_broadcast');

        if ($forceFresh && $this->allowForceRefresh()) {
            $rangesFresh = null;
            $broadcastFresh = null;
            Cache::forget('v3rnet_upstream_feed_backoff');
        }

        $needRanges = !is_array($rangesFresh);
        $needBroadcast = !is_array($broadcastFresh);

        if (($needRanges || $needBroadcast) && !Cache::has('v3rnet_upstream_feed_backoff') && $this->apiKey !== '') {
            try {
                $responses = Http::pool(function (Pool $pool) use ($needRanges, $needBroadcast) {
                    $reqs = [];
                    if ($needRanges && $this->coreUrl !== '') {
                        $reqs[] = $pool->as('ranges')
                            ->withHeaders(['mapikey' => $this->apiKey, 'Accept' => 'application/json'])
                            ->connectTimeout(2)
                            ->timeout(4)
                            ->get("{$this->coreUrl}/v1/active-ranges");
                    }
                    if ($needBroadcast && $this->webUrl !== '') {
                        $reqs[] = $pool->as('broadcast')
                            ->withHeaders(['mapikey' => $this->apiKey, 'Accept' => 'application/json'])
                            ->connectTimeout(2)
                            ->timeout(4)
                            ->get("{$this->webUrl}/api/v1/global-broadcast");
                    }
                    return $reqs;
                });

                $anyFailed = false;

                if ($needRanges && isset($responses['ranges'])) {
                    $rResp = $responses['ranges'];
                    if ($rResp instanceof \Illuminate\Http\Client\Response && $rResp->successful()) {
                        $json = $rResp->json() ?? [];
                        $raw = is_array($json['data']['active_ranges'] ?? null) ? $json['data']['active_ranges'] : [];
                        $rangesFresh = [
                            'ok' => (bool) ($json['success'] ?? true),
                            'status' => $rResp->status(),
                            'message' => $this->maskUpstreamBranding((string) ($json['message'] ?? 'Global routing ranges fetched')),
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
                        Cache::put('v3rnet_active_ranges', $rangesFresh, now()->addSeconds(60));
                        Cache::put('v3rnet_active_ranges_stale', $rangesFresh, now()->addMinutes(30));
                    } else {
                        $anyFailed = true;
                        Log::warning('V3RNET active-ranges upstream error', [
                            'detail' => $rResp instanceof \Throwable ? $rResp->getMessage() : 'HTTP error',
                        ]);
                    }
                }

                if ($needBroadcast && isset($responses['broadcast'])) {
                    $bResp = $responses['broadcast'];
                    if ($bResp instanceof \Illuminate\Http\Client\Response && $bResp->successful()) {
                        $json = $bResp->json() ?? [];
                        $raw = is_array($json['data'] ?? null) ? $json['data'] : [];
                        $normalized = array_values(array_map(function ($item) {
                            $number = trim((string) ($item['number'] ?? ''));
                            $range = $this->normalizeNumberToRange($number);
                            $timeMs = (int) ($item['time'] ?? 0);
                            $tsSec = $timeMs > 0 ? (int) floor($timeMs / 1000) : time();
                            $service = strtoupper(trim((string) ($item['service'] ?? 'OTHER')));
                            $country = trim((string) ($item['country'] ?? 'Unknown')) ?: 'Unknown';
                            $operator = trim((string) ($item['operator'] ?? 'Mobile')) ?: 'Mobile';

                            return [
                                'id' => (string) ($item['id'] ?? md5($number . $tsSec . ($item['otp'] ?? ''))),
                                'number' => $number,
                                'range' => $range,
                                'otp' => $this->maskUpstreamBranding((string) ($item['otp'] ?? '')),
                                'service' => $service,
                                'country' => $country,
                                'iso' => $this->resolveIsoFromCountryAndRange($country, $range),
                                'operator' => $operator,
                                'time' => $timeMs,
                                'time_sec' => $tsSec,
                                'time_formatted' => date('h:i:s A', $tsSec),
                            ];
                        }, $raw));

                        $this->mergeIntoRollingDirectory($normalized);

                        $broadcastFresh = [
                            'ok' => (bool) ($json['success'] ?? true),
                            'status' => $bResp->status(),
                            'message' => $this->maskUpstreamBranding((string) ($json['message'] ?? 'Global Live Feed Fetched')),
                            'count' => count($normalized),
                            'events' => $normalized,
                        ];
                        Cache::put('v3rnet_global_broadcast', $broadcastFresh, now()->addSeconds(15));
                        Cache::put('v3rnet_global_broadcast_stale', $broadcastFresh, now()->addMinutes(30));
                    } else {
                        $anyFailed = true;
                        Log::warning('V3RNET global-broadcast upstream error', [
                            'detail' => $bResp instanceof \Throwable ? $bResp->getMessage() : 'HTTP error',
                        ]);
                    }
                }

                if ($anyFailed) {
                    Cache::put('v3rnet_upstream_feed_backoff', true, now()->addSeconds(20));
                }
            } catch (\Throwable $e) {
                Log::warning('V3RNET Http::pool failure', ['error' => $e->getMessage()]);
                Cache::put('v3rnet_upstream_feed_backoff', true, now()->addSeconds(20));
            }
        }

        if (!is_array($rangesFresh)) {
            $rangesFresh = Cache::get('v3rnet_active_ranges_stale', [
                'ok' => false,
                'status' => 502,
                'message' => 'Serving cached route matrix',
                'cached' => true,
                'ranges' => [],
            ]);
        }

        if (!is_array($broadcastFresh)) {
            $broadcastFresh = Cache::get('v3rnet_global_broadcast_stale', [
                'ok' => false,
                'status' => 502,
                'message' => 'Serving cached live feed',
                'count' => 0,
                'events' => [],
            ]);
        }

        return [$rangesFresh, $broadcastFresh];
    }

    public function fetchActiveRanges(bool $forceFresh = false): array
    {
        [$rangesRes] = $this->getSyncedFeeds($forceFresh);
        return $rangesRes;
    }

    public function fetchGlobalBroadcast(bool $forceFresh = false): array
    {
        [, $broadcastRes] = $this->getSyncedFeeds($forceFresh);
        return $broadcastRes;
    }

    public function buildConsoleSnapshot(bool $forceFresh = false, bool $cacheOnly = false): array
    {
        if ($cacheOnly && !$forceFresh) {
            $cachedSnap = Cache::get('v3rnet_console_snapshot');
            if (is_array($cachedSnap) && isset($cachedSnap['country_dist'])) {
                return $cachedSnap;
            }
        }

        [$activeRes, $broadcastRes] = $this->getSyncedFeeds($forceFresh);

        $rollingEvents = Cache::get('v3rnet_rolling_broadcast', []);
        if (!is_array($rollingEvents)) {
            $rollingEvents = [];
        }
        $feedEvents = !empty($broadcastRes['events']) ? $broadcastRes['events'] : $rollingEvents;

        // Index known geo metadata observed directly from global-broadcast events
        $liveGeoByRange = [];
        foreach ($rollingEvents as $ev) {
            if (!empty($ev['range']) && empty($liveGeoByRange[$ev['range']])) {
                $cName = (string) ($ev['country'] ?? 'Unknown');
                $liveGeoByRange[$ev['range']] = [
                    'country' => $cName,
                    'operator' => (string) ($ev['operator'] ?? 'Mobile'),
                    'iso' => $this->resolveIsoFromCountryAndRange($cName, (string) $ev['range']),
                ];
            }
        }

        $appHits = [];
        $topHitRanges = [];
        $countryStats = [];
        $totalHits = 0;

        foreach ($activeRes['ranges'] as $route) {
            $svcUpper = strtoupper($route['service'] ?: 'OTHER');
            $hits = (int) $route['hits'];
            $totalHits += $hits;
            $appHits[$svcUpper] = ($appHits[$svcUpper] ?? 0) + $hits;

            $geo = $liveGeoByRange[$route['range']] ?? null;
            $countryName = trim((string) ($geo['country'] ?? $route['country'] ?? 'International')) ?: 'International';
            $iso = $geo['iso'] ?? ($route['iso'] ?? $this->resolveIsoFromCountryAndRange($countryName, $route['range']));

            $cKey = strtoupper($countryName);
            if (!isset($countryStats[$cKey])) {
                $countryStats[$cKey] = [
                    'country' => $countryName,
                    'iso' => $iso,
                    'hits' => 0,
                    'routes' => 0,
                ];
            }
            $countryStats[$cKey]['hits'] += $hits;
            $countryStats[$cKey]['routes']++;
            if ($countryStats[$cKey]['iso'] === 'UN' && $iso !== 'UN') {
                $countryStats[$cKey]['iso'] = $iso;
            }

            $topHitRanges[] = [
                'range' => $route['range'],
                'service' => $svcUpper,
                'tag' => $route['tag'] ?: 'General',
                'hits' => $hits,
                'country' => $countryName,
                'operator' => $geo['operator'] ?? $route['operator'],
                'iso' => $iso,
            ];
        }

        if (empty($appHits)) {
            foreach ($rollingEvents as $ev) {
                $svcUpper = strtoupper($ev['service'] ?: 'OTHER');
                $appHits[$svcUpper] = ($appHits[$svcUpper] ?? 0) + 1;
                $totalHits++;
            }
        }

        if (empty($countryStats)) {
            foreach ($rollingEvents as $ev) {
                $countryName = trim((string) ($ev['country'] ?? 'Unknown')) ?: 'Unknown';
                $iso = $ev['iso'] ?? $this->resolveIsoFromCountryAndRange($countryName, (string) ($ev['range'] ?? ''));
                $cKey = strtoupper($countryName);
                if (!isset($countryStats[$cKey])) {
                    $countryStats[$cKey] = [
                        'country' => $countryName,
                        'iso' => $iso,
                        'hits' => 0,
                        'routes' => 0,
                    ];
                }
                $countryStats[$cKey]['hits']++;
                $countryStats[$cKey]['routes']++;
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

        usort($topHitRanges, static fn ($a, $b) => $b['hits'] <=> $a['hits']);
        $topHitRanges = array_slice($topHitRanges, 0, 25);

        $countryList = array_values($countryStats);
        usort($countryList, static fn ($a, $b) => $b['hits'] <=> $a['hits']);
        $countryTotalHits = max(1, array_sum(array_column($countryList, 'hits')));
        $countryDist = [];
        foreach (array_slice($countryList, 0, 8) as $cRow) {
            $countryDist[] = [
                'country' => $cRow['country'],
                'iso' => $cRow['iso'],
                'hits' => $cRow['hits'],
                'routes' => $cRow['routes'],
                'percent' => round(($cRow['hits'] / $countryTotalHits) * 100, 1),
            ];
        }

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

        // Ensure every live feed event has uppercase ISO for flag rendering
        $normalizedFeed = array_map(function ($ev) {
            if (!isset($ev['iso'])) {
                $ev['iso'] = $this->resolveIsoFromCountryAndRange((string) ($ev['country'] ?? ''), (string) ($ev['range'] ?? ''));
            }
            return $ev;
        }, array_slice($feedEvents, 0, 50));

        $snapshot = [
            'ok' => $activeRes['ok'] || $broadcastRes['ok'],
            'synced_at' => now()->format('h:i:s A'),
            'api_status' => [
                'active_ranges_ok' => $activeRes['ok'],
                'global_broadcast_ok' => $broadcastRes['ok'],
                'active_ranges_msg' => $this->maskUpstreamBranding((string) ($activeRes['message'] ?? '')),
                'global_broadcast_msg' => $this->maskUpstreamBranding((string) ($broadcastRes['message'] ?? '')),
            ],
            'stats' => [
                'total_active_routes' => count($activeRes['ranges']),
                'total_hits' => $totalHits,
                'live_events_count' => count($feedEvents),
                'rolling_events_count' => count($rollingEvents),
                'unique_carriers' => count($carrierCounts),
                'unique_countries' => count($countryList),
            ],
            'top_apps' => $topApps,
            'carrier_dist' => $carrierDist,
            'country_dist' => $countryDist,
            'top_hit_ranges' => $topHitRanges,
            'live_feed' => $normalizedFeed,
        ];

        Cache::put('v3rnet_console_snapshot', $snapshot, now()->addMinutes(10));
        return $snapshot;
    }

    public function buildMasterRangeDirectory(bool $forceFresh = false, bool $cacheOnly = false): array
    {
        if ($cacheOnly && !$forceFresh) {
            $cachedDir = Cache::get('v3rnet_master_directory_payload');
            if (is_array($cachedDir) && !empty($cachedDir['ranges'])) {
                $cachedDir['ranges'] = $this->attachPerformanceToRanges($cachedDir['ranges']);
                return $cachedDir;
            }
        }

        [$activeRes] = $this->getSyncedFeeds($forceFresh);

        $rollingEvents = Cache::get('v3rnet_rolling_broadcast', []);
        if (!is_array($rollingEvents)) {
            $rollingEvents = [];
        }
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

        foreach ($activeRes['ranges'] as $route) {
            $svcUpper = strtoupper(trim($route['service'] ?: 'OTHER'));
            $svcLabel = in_array($svcUpper, ['VERIFY', 'AUTHMSG', 'TWVERIFY', 'IMO', 'PAYPAL', 'TINDER', 'OTHER'], true)
                ? $svcUpper
                : Str::title(strtolower($svcUpper));

            $tag = trim((string) ($route['tag'] ?? 'General')) ?: 'General';
            $key = $svcUpper . '|' . $route['range'] . '|' . $tag;
            $activeServiceRanges[$svcUpper . '|' . $route['range']] = true;
            $geo = $liveGeoByRange[$route['range']] ?? null;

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

        $list = array_values($entries);
        usort($list, static fn ($a, $b) => $b['hits'] <=> $a['hits']);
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

        $list = $this->attachPerformanceToRanges($list);

        $payload = [
            'ok' => $activeRes['ok'],
            'synced_at' => now()->format('h:i:s A'),
            'count' => count($list),
            'ranges' => $list,
        ];
        Cache::put('v3rnet_master_directory_payload', $payload, now()->addMinutes(10));

        return $payload;
    }

    /**
     * Computes real internal Win Rate (%) and Avg OTP arrival speed (seconds)
     * from user_numbers & user_otps over the last 30 days (cached 30s).
     */
    public function getInternalPrefixPerformanceMap(): array
    {
        return Cache::remember('v3rnet_prefix_perf_map_v1', 30, function () {
            try {
                $since = now()->subDays(30);
                $cutoffPending = now()->subMinutes(20);

                $numbers = UserNumber::query()
                    ->select(['id', 'range_used', 'status', 'requested_at'])
                    ->whereNotNull('range_used')
                    ->where('requested_at', '>=', $since)
                    ->get();

                if ($numbers->isEmpty()) {
                    return ['by_range' => [], 'by_digits' => []];
                }

                $earliestOtpAt = [];
                $otpRows = UserOtp::query()
                    ->select(['user_number_id', 'otp_created_at', 'created_at'])
                    ->whereNotNull('user_number_id')
                    ->where('created_at', '>=', $since)
                    ->get();

                foreach ($otpRows as $otpRow) {
                    $nid = (int) $otpRow->user_number_id;
                    $tsRaw = $otpRow->otp_created_at ?: $otpRow->created_at;
                    if (! $tsRaw) {
                        continue;
                    }
                    try {
                        $ts = Carbon::parse((string) $tsRaw, 'UTC')->getTimestamp();
                    } catch (\Throwable) {
                        continue;
                    }
                    if (! isset($earliestOtpAt[$nid]) || $ts < $earliestOtpAt[$nid]) {
                        $earliestOtpAt[$nid] = $ts;
                    }
                }

                $rangeAcc = [];
                $digitsAcc = [];

                foreach ($numbers as $num) {
                    $normRange = strtoupper(ltrim(trim((string) $num->range_used), '+'));
                    if ($normRange === '') {
                        continue;
                    }
                    $prefixPart = explode('X', $normRange)[0];
                    $digits = preg_replace('/\D+/', '', $prefixPart) ?? '';
                    $digits6 = strlen($digits) >= 6 ? substr($digits, 0, 6) : $digits;

                    $hasOtp = isset($earliestOtpAt[$num->id]);
                    $isSuccess = $num->status === 'success' || $hasOtp;
                    $isTimedOutPending = $num->status === 'pending'
                        && $num->requested_at
                        && $num->requested_at->lt($cutoffPending);
                    $isDecided = $isSuccess || $num->status === 'failed' || $isTimedOutPending;

                    if (! $isDecided) {
                        continue;
                    }

                    $speedSec = null;
                    if ($hasOtp && $num->requested_at) {
                        $reqTs = $num->requested_at->copy()->utc()->getTimestamp();
                        $diff = $earliestOtpAt[$num->id] - $reqTs;
                        if ($diff >= 0 && $diff <= 1800) {
                            $speedSec = $diff;
                        }
                    }

                    if (! isset($rangeAcc[$normRange])) {
                        $rangeAcc[$normRange] = ['total' => 0, 'success' => 0, 'speed_sum' => 0, 'speed_cnt' => 0];
                    }
                    $rangeAcc[$normRange]['total']++;
                    if ($isSuccess) {
                        $rangeAcc[$normRange]['success']++;
                    }
                    if ($speedSec !== null) {
                        $rangeAcc[$normRange]['speed_sum'] += $speedSec;
                        $rangeAcc[$normRange]['speed_cnt']++;
                    }

                    if ($digits6 !== '') {
                        if (! isset($digitsAcc[$digits6])) {
                            $digitsAcc[$digits6] = ['total' => 0, 'success' => 0, 'speed_sum' => 0, 'speed_cnt' => 0];
                        }
                        $digitsAcc[$digits6]['total']++;
                        if ($isSuccess) {
                            $digitsAcc[$digits6]['success']++;
                        }
                        if ($speedSec !== null) {
                            $digitsAcc[$digits6]['speed_sum'] += $speedSec;
                            $digitsAcc[$digits6]['speed_cnt']++;
                        }
                    }
                }

                $finalize = static function (array $accMap): array {
                    $out = [];
                    foreach ($accMap as $k => $v) {
                        if ($v['total'] < 3 || $v['success'] <= 0) {
                            continue;
                        }
                        $winRate = (int) round(($v['success'] / $v['total']) * 100);
                        if ($winRate < 15) {
                            continue;
                        }
                        $out[(string) $k] = [
                            'win_rate' => $winRate,
                            'avg_otp_seconds' => $v['speed_cnt'] > 0
                                ? (int) max(1, round($v['speed_sum'] / $v['speed_cnt']))
                                : null,
                            'samples' => (int) $v['total'],
                        ];
                    }
                    return $out;
                };

                return [
                    'by_range' => $finalize($rangeAcc),
                    'by_digits' => $finalize($digitsAcc),
                ];
            } catch (\Throwable) {
                return ['by_range' => [], 'by_digits' => []];
            }
        });
    }

    public function lookupPrefixPerformance(array $perfMap, ?string $prefixRange, ?string $digitsPrefix = null): ?array
    {
        $normRange = strtoupper(ltrim(trim((string) $prefixRange), '+'));
        if ($normRange !== '' && isset($perfMap['by_range'][$normRange])) {
            return $perfMap['by_range'][$normRange];
        }

        $cleanDigits = preg_replace('/\D+/', '', (string) $digitsPrefix) ?? '';
        if ($cleanDigits === '' && $normRange !== '') {
            $cleanDigits = preg_replace('/\D+/', '', explode('X', $normRange)[0]) ?? '';
        }
        $d6 = strlen($cleanDigits) >= 6 ? substr($cleanDigits, 0, 6) : $cleanDigits;

        if ($d6 !== '' && isset($perfMap['by_digits'][$d6])) {
            return $perfMap['by_digits'][$d6];
        }

        return null;
    }

    private function attachPerformanceToRanges(array $list): array
    {
        $perfMap = $this->getInternalPrefixPerformanceMap();
        foreach ($list as &$item) {
            $perf = $this->lookupPrefixPerformance($perfMap, (string) ($item['range'] ?? ''), null);
            $item['win_rate'] = $perf['win_rate'] ?? null;
            $item['avg_otp_seconds'] = $perf['avg_otp_seconds'] ?? null;
            $item['perf_samples'] = $perf['samples'] ?? 0;
        }
        unset($item);
        return $list;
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
        usort($merged, static fn ($a, $b) => ($b['time_sec'] ?? 0) <=> ($a['time_sec'] ?? 0));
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

    /**
     * Dedicated concurrent pull for the 30-second Prefix & Number Tracker engine.
     * Bypasses the 60s cache read so every 30s cycle observes fresh upstream data,
     * while simultaneously warming the console/range caches and preserving full raw numbers.
     */
    public function pullFreshUpstreamForTracker(): array
    {
        if ($this->apiKey === '' || ($this->coreUrl === '' && $this->webUrl === '')) {
            return [
                'ranges_ok' => false,
                'broadcast_ok' => false,
                'ranges' => [],
                'events' => [],
                'message' => 'Upstream gateway is not configured.',
            ];
        }

        $rangesOk = false;
        $broadcastOk = false;
        $parsedRanges = [];
        $parsedEvents = [];
        $messages = [];

        try {
            $responses = Http::pool(function (Pool $pool) {
                $curlOpts = defined('CURL_IPRESOLVE_V4')
                    ? ['curl' => [CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4]]
                    : [];
                $reqs = [];
                if ($this->coreUrl !== '') {
                    $reqs[] = $pool->as('ranges')
                        ->withOptions($curlOpts)
                        ->withHeaders(['mapikey' => $this->apiKey, 'Accept' => 'application/json'])
                        ->connectTimeout(3)
                        ->timeout(6)
                        ->get("{$this->coreUrl}/v1/active-ranges");
                }
                if ($this->webUrl !== '') {
                    $reqs[] = $pool->as('broadcast')
                        ->withOptions($curlOpts)
                        ->withHeaders(['mapikey' => $this->apiKey, 'Accept' => 'application/json'])
                        ->connectTimeout(3)
                        ->timeout(5)
                        ->get("{$this->webUrl}/api/v1/global-broadcast");
                }
                return $reqs;
            });

            if (isset($responses['ranges']) && $responses['ranges'] instanceof \Illuminate\Http\Client\Response && $responses['ranges']->successful()) {
                $rResp = $responses['ranges'];
                $json = $rResp->json() ?? [];
                $raw = is_array($json['data']['active_ranges'] ?? null) ? $json['data']['active_ranges'] : [];
                $rangesOk = (bool) ($json['success'] ?? true);

                foreach ($raw as $r) {
                    if (!is_array($r)) {
                        continue;
                    }
                    $rawRange = trim((string) ($r['range'] ?? ''));
                    if ($rawRange === '') {
                        continue;
                    }
                    $rangeUpper = strtoupper($rawRange);
                    $service = trim((string) ($r['service'] ?? 'OTHER'));
                    [$geoCountry, $geoOp, $geoIso] = $this->resolveGeoFromRange($rangeUpper);
                    $country = trim((string) ($r['country'] ?? '')) ?: $geoCountry;
                    $operator = trim((string) ($r['operator'] ?? '')) ?: $geoOp;
                    $iso = trim((string) ($r['iso'] ?? '')) ?: $this->resolveIsoFromCountryAndRange($country, $rangeUpper);

                    $parsedRanges[] = [
                        'range' => $rangeUpper,
                        'raw_range' => $rawRange,
                        'service' => $service,
                        'tag' => trim((string) ($r['tag'] ?? 'General')) ?: 'General',
                        'hits' => max(0, (int) ($r['hits'] ?? 0)),
                        'country' => $country,
                        'operator' => $operator,
                        'iso' => $iso ?: $geoIso,
                    ];
                }

                $warmPayload = [
                    'ok' => $rangesOk,
                    'status' => $rResp->status(),
                    'message' => $this->maskUpstreamBranding((string) ($json['message'] ?? 'Global routing ranges fetched')),
                    'cached' => (bool) ($json['cached'] ?? false),
                    'ranges' => $parsedRanges,
                ];
                Cache::put('v3rnet_active_ranges', $warmPayload, now()->addSeconds(30));
                Cache::put('v3rnet_active_ranges_stale', $warmPayload, now()->addMinutes(30));
            } else {
                $messages[] = 'active-ranges unavailable';
            }

            if (isset($responses['broadcast']) && $responses['broadcast'] instanceof \Illuminate\Http\Client\Response && $responses['broadcast']->successful()) {
                $bResp = $responses['broadcast'];
                $json = $bResp->json() ?? [];
                $raw = is_array($json['data'] ?? null) ? $json['data'] : [];
                $broadcastOk = (bool) ($json['success'] ?? true);

                $rollingNormalized = [];
                foreach ($raw as $item) {
                    if (!is_array($item)) {
                        continue;
                    }
                    $rawNumber = trim((string) ($item['number'] ?? ''));
                    if ($rawNumber === '') {
                        continue;
                    }
                    $range = $this->normalizeNumberToRange($rawNumber);
                    $timeMs = (int) ($item['time'] ?? 0);
                    $tsSec = $timeMs > 0 ? (int) floor($timeMs / 1000) : time();
                    $rawService = trim((string) ($item['service'] ?? 'OTHER'));
                    $maskedOtp = $this->maskUpstreamBranding((string) ($item['otp'] ?? ''));
                    $country = trim((string) ($item['country'] ?? '')) ?: 'Unknown';
                    $operator = trim((string) ($item['operator'] ?? '')) ?: 'Mobile';
                    if ($country === 'Unknown') {
                        [$fallbackCountry, $fallbackOp] = $this->resolveGeoFromRange($rawNumber);
                        if ($fallbackCountry !== 'International') {
                            $country = $fallbackCountry;
                        }
                        if ($operator === 'Mobile' && $fallbackOp !== 'Mobile Carrier') {
                            $operator = $fallbackOp;
                        }
                    }
                    $iso = $this->resolveIsoFromCountryAndRange($country, $rawNumber);
                    $rawId = (string) ($item['id'] ?? md5($rawNumber . '|' . $tsSec . '|' . $maskedOtp));
                    $maskedId = $this->maskNid($rawId);

                    $parsedEvents[] = [
                        'id' => $maskedId,
                        'raw_number' => $rawNumber,
                        'range' => $range,
                        'otp' => $maskedOtp,
                        'extracted_code' => $this->extractOtpCode($maskedOtp),
                        'raw_service' => $rawService,
                        'country' => $country,
                        'iso' => $iso,
                        'operator' => $operator,
                        'time_ms' => $timeMs,
                        'time_sec' => $tsSec,
                    ];

                    $rollingNormalized[] = [
                        'id' => $maskedId,
                        'number' => $rawNumber,
                        'range' => $range,
                        'otp' => $maskedOtp,
                        'service' => strtoupper($rawService ?: 'OTHER'),
                        'country' => $country,
                        'iso' => $iso,
                        'operator' => $operator,
                        'time' => $timeMs,
                        'time_sec' => $tsSec,
                        'time_formatted' => date('h:i:s A', $tsSec),
                    ];
                }

                $this->mergeIntoRollingDirectory($rollingNormalized);

                $warmBroadcast = [
                    'ok' => $broadcastOk,
                    'status' => $bResp->status(),
                    'message' => $this->maskUpstreamBranding((string) ($json['message'] ?? 'Global Live Feed Fetched')),
                    'count' => count($rollingNormalized),
                    'events' => $rollingNormalized,
                ];
                Cache::put('v3rnet_global_broadcast', $warmBroadcast, now()->addSeconds(15));
                Cache::put('v3rnet_global_broadcast_stale', $warmBroadcast, now()->addMinutes(30));
            } else {
                $messages[] = 'global-broadcast unavailable';
            }
        } catch (\Throwable $e) {
            Log::warning('V3RNET tracker upstream pull error', ['error' => $e->getMessage()]);
            $messages[] = 'Upstream network timeout';
        }

        return [
            'ranges_ok' => $rangesOk,
            'broadcast_ok' => $broadcastOk,
            'ranges' => $parsedRanges,
            'events' => $parsedEvents,
            'message' => empty($messages)
                ? 'Synced OK'
                : $this->maskUpstreamBranding(implode('; ', $messages)),
        ];
    }

    public function resolveGeoFromRange(string $range): array
    {
        $digits = preg_replace('/[^0-9]/', '', $range) ?? '';
        foreach (self::PREFIX_GEO_MAP as $prefix => $geo) {
            if (str_starts_with($digits, (string) $prefix)) {
                return $geo;
            }
        }

        return ['International', 'Mobile Carrier', 'UN'];
    }

    public function resolveIsoFromCountryAndRange(string $country, string $range = ''): string
    {
        $lower = strtolower(trim($country));
        if ($lower !== '' && isset(self::COUNTRY_NAME_ISO_MAP[$lower])) {
            return self::COUNTRY_NAME_ISO_MAP[$lower];
        }
        if ($range !== '') {
            [, , $iso] = $this->resolveGeoFromRange($range);
            if ($iso !== 'UN') {
                return strtoupper($iso);
            }
        }
        return 'UN';
    }
}
