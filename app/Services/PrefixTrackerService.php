<?php

namespace App\Services;

use App\Models\PrefixTrackerEntry;
use App\Models\PrefixTrackerNumber;
use App\Models\PrefixTrackerState;
use Carbon\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class PrefixTrackerService
{
    public const TZ = 'Asia/Jakarta';
    public const DEFAULT_INTERVAL_SECONDS = 10;
    private const SEEN_IDS_CACHE_KEY = 'v3rnet_prefix_tracker_seen_ids_v1';
    private const MAX_SEEN_IDS = 4000;

    private const PRIORITY_SERVICES = [
        'TELEGRAM' => 1,
        'WHATSAPP' => 2,
        'INSTAGRAM' => 3,
        'FACEBOOK' => 4,
        'TIKTOK' => 5,
        'GOOGLE' => 6,
        'DISCORD' => 7,
        'TWITTER' => 8,
    ];

    public function __construct(private readonly ZenexApiService $zenex)
    {
    }

    /**
     * Opportunistically syncs if the last sync was >= $intervalSeconds ago (or never synced),
     * guarded by an atomic cache lock so concurrent web requests never stack or block.
     */
    public function syncIfDue(int $intervalSeconds = self::DEFAULT_INTERVAL_SECONDS, bool $force = false, string $trigger = 'auto'): array
    {
        if (!$this->tablesReady()) {
            return [
                'synced' => false,
                'skipped_reason' => 'tables_missing',
            ];
        }

        $state = $this->getOrCreateState();
        $nowWib = Carbon::now(self::TZ);

        if (!$force && $state->last_synced_at !== null) {
            $lastSynced = Carbon::parse($state->last_synced_at, self::TZ);
            $elapsed = max(0, (int) $lastSynced->diffInSeconds($nowWib, false));
            if ($elapsed < $intervalSeconds) {
                return [
                    'synced' => false,
                    'skipped_reason' => 'within_interval',
                    'elapsed_sec' => $elapsed,
                ];
            }
        }

        if ($force && Cache::has('v3rnet_prefix_tracker_manual_cooldown')) {
            return [
                'synced' => false,
                'skipped_reason' => 'cooldown',
            ];
        }

        try {
            $lock = Cache::lock('v3rnet_prefix_tracker_sync_lock', 15);
            if (!$lock->get()) {
                return [
                    'synced' => false,
                    'skipped_reason' => 'in_progress',
                ];
            }
        } catch (\Throwable $e) {
            Log::warning('V3RNET PrefixTrackerService lock fallback', ['error' => $e->getMessage()]);
            $lock = null;
        }

        try {
            if ($force) {
                Cache::put('v3rnet_prefix_tracker_manual_cooldown', true, now()->addSeconds(5));
            }
            return $this->syncCycle($trigger);
        } finally {
            optional($lock)->release();
        }
    }

    /**
     * Executes one complete 30-second tracking cycle against /v1/active-ranges and /api/v1/global-broadcast,
     * persisting daily prefix entries AND any numbers longer than their base prefix into MySQL.
     */
    public function syncCycle(string $trigger = 'daemon'): array
    {
        $startedAt = microtime(true);
        $nowWib = Carbon::now(self::TZ);
        $todayDate = $nowWib->format('Y-m-d');
        $nowStr = $nowWib->format('Y-m-d H:i:s');

        $pulled = $this->zenex->pullFreshUpstreamForTracker();
        $rangesOk = (bool) ($pulled['ranges_ok'] ?? false);
        $broadcastOk = (bool) ($pulled['broadcast_ok'] ?? false);
        $rawRanges = is_array($pulled['ranges'] ?? null) ? $pulled['ranges'] : [];
        $rawEvents = is_array($pulled['events'] ?? null) ? $pulled['events'] : [];

        $newPrefixes = 0;
        $newNumbers = 0;

        $seenIds = Cache::get(self::SEEN_IDS_CACHE_KEY, []);
        if (!is_array($seenIds)) {
            $seenIds = [];
        }
        $seenLookup = array_fill_keys($seenIds, true);

        try {
            DB::transaction(function () use (
                $rangesOk,
                $rawRanges,
                $rawEvents,
                $todayDate,
                $nowWib,
                $nowStr,
                &$newPrefixes,
                &$newNumbers,
                &$seenIds,
                &$seenLookup
            ) {
                // Preload today's entries indexed by "SERVICE|PREFIX_RANGE"
                /** @var \Illuminate\Support\Collection<int, PrefixTrackerEntry> $existingToday */
                $existingToday = PrefixTrackerEntry::where('tracked_date', $todayDate)->get();
                $entriesByKey = [];
                foreach ($existingToday as $entry) {
                    $entriesByKey[$entry->service . '|' . $entry->prefix_range] = $entry;
                }

                $dirtyEntryIds = [];

                // 1) Process /v1/active-ranges
                if ($rangesOk) {
                    PrefixTrackerEntry::where('tracked_date', $todayDate)
                        ->where('is_currently_active', true)
                        ->update(['is_currently_active' => false]);

                    // Aggregate duplicate (service, range) rows within the same active-ranges snapshot
                    $aggregated = [];
                    foreach ($rawRanges as $r) {
                        $rawRange = (string) ($r['raw_range'] ?? $r['range'] ?? '');
                        $numInfo = $this->analyzeRawNumber($rawRange);
                        if ($numInfo['leading_digits'] === '') {
                            continue;
                        }

                        $service = $this->classifyService((string) ($r['service'] ?? 'OTHER'), '');
                        // If active-ranges ever supplies an unmasked full phone number, group it under its 6-digit prefix
                        if ($numInfo['is_full_number'] && strlen($numInfo['leading_digits']) >= 6) {
                            $digitsPrefix = substr($numInfo['leading_digits'], 0, 6);
                            $prefixRange = $digitsPrefix . 'XXX';
                        } else {
                            $prefixRange = strtoupper(ltrim($numInfo['compact'], '+'));
                            $digitsPrefix = $numInfo['leading_digits'];
                        }

                        $aggKey = $service . '|' . $prefixRange;
                        if (!isset($aggregated[$aggKey])) {
                            $aggregated[$aggKey] = [
                                'service' => $service,
                                'prefix_range' => $prefixRange,
                                'digits_prefix' => $digitsPrefix,
                                'hits' => 0,
                                'country' => (string) ($r['country'] ?? 'International'),
                                'iso' => (string) ($r['iso'] ?? 'UN'),
                                'operator' => (string) ($r['operator'] ?? 'Mobile Carrier'),
                                'tag' => (string) ($r['tag'] ?? 'General'),
                                'extra_numbers' => [],
                            ];
                        }

                        $aggregated[$aggKey]['hits'] += max(0, (int) ($r['hits'] ?? 0));
                        if ($numInfo['is_full_number'] || strlen($numInfo['clean_digits']) > 6) {
                            $aggregated[$aggKey]['extra_numbers'][] = $numInfo;
                        }
                    }

                    foreach ($aggregated as $aggKey => $item) {
                        $entry = $entriesByKey[$aggKey] ?? null;

                        if (!$entry) {
                            $entry = PrefixTrackerEntry::create([
                                'tracked_date' => $todayDate,
                                'service' => $item['service'],
                                'prefix_range' => $item['prefix_range'],
                                'digits_prefix' => $item['digits_prefix'],
                                'country' => $item['country'],
                                'iso' => $item['iso'],
                                'operator' => $item['operator'],
                                'tag' => $item['tag'],
                                'source' => 'active-ranges',
                                'api_hits' => $item['hits'],
                                'broadcast_hits' => 0,
                                'total_hits' => $item['hits'],
                                'captured_numbers_count' => 0,
                                'full_numbers_count' => 0,
                                'is_currently_active' => true,
                                'first_detected_at' => $nowStr,
                                'last_detected_at' => $nowStr,
                                'last_seen_active_at' => $nowStr,
                            ]);
                            $entriesByKey[$aggKey] = $entry;
                            $newPrefixes++;
                        } else {
                            $prevApiHits = (int) $entry->api_hits;
                            $snapHits = (int) $item['hits'];

                            $entry->is_currently_active = true;
                            $entry->last_seen_active_at = $nowStr;

                            if ($snapHits > $prevApiHits) {
                                $delta = $snapHits - $prevApiHits;
                                $entry->api_hits = $snapHits;
                                $entry->total_hits = max($snapHits, (int) $entry->total_hits + $delta);
                                $entry->last_detected_at = $nowStr;
                            } elseif ($snapHits > (int) $entry->total_hits) {
                                $entry->total_hits = $snapHits;
                            }

                            if ($entry->source === 'global-broadcast') {
                                $entry->source = 'both';
                            }
                            if (($entry->country === 'International' || $entry->country === 'Unknown') && $item['country'] !== 'International') {
                                $entry->country = $item['country'];
                            }
                            if ($entry->iso === 'UN' && $item['iso'] !== 'UN') {
                                $entry->iso = $item['iso'];
                            }
                            if ($item['tag'] !== '' && $entry->tag === 'Live Broadcast') {
                                $entry->tag = $item['tag'];
                            }
                            $entry->save();
                        }

                        // Capture if active-ranges itself exposed a number/sub-prefix > 6 digits
                        foreach ($item['extra_numbers'] as $numInfo) {
                            $baseLen = min(6, strlen($entry->digits_prefix));
                            $created = $this->upsertCapturedNumber(
                                entry: $entry,
                                trackedDate: $todayDate,
                                numInfo: $numInfo,
                                basePrefixLen: $baseLen,
                                country: $entry->country,
                                iso: $entry->iso,
                                operator: $entry->operator,
                                otpCode: null,
                                otpPreview: null,
                                detectedAtStr: $nowStr,
                                incrementHitOnExisting: false
                            );
                            if ($created) {
                                $newNumbers++;
                            }
                            $dirtyEntryIds[$entry->id] = $entry;
                        }
                    }
                }

                // 2) Process /api/v1/global-broadcast (chronological order)
                usort($rawEvents, static fn ($a, $b) => ((int) ($a['time_ms'] ?? 0)) <=> ((int) ($b['time_ms'] ?? 0)));

                // Cache entries for any event dates outside today (e.g. around midnight WIB rollover)
                $entriesByDate = [$todayDate => &$entriesByKey];

                foreach ($rawEvents as $ev) {
                    $evId = trim((string) ($ev['id'] ?? ''));
                    if ($evId !== '' && isset($seenLookup[$evId])) {
                        continue;
                    }

                    $rawNum = (string) ($ev['raw_number'] ?? '');
                    $numInfo = $this->analyzeRawNumber($rawNum);
                    if ($numInfo['leading_digits'] === '' && $numInfo['clean_digits'] === '') {
                        continue;
                    }

                    $otpText = $this->zenex->maskUpstreamBranding((string) ($ev['otp'] ?? ''));
                    $otpCode = $ev['extracted_code'] ?? $this->zenex->extractOtpCode($otpText);
                    $service = $this->classifyService((string) ($ev['raw_service'] ?? 'OTHER'), $otpText);

                    $timeMs = (int) ($ev['time_ms'] ?? 0);
                    if ($timeMs > 1700000000000) {
                        $evWib = Carbon::createFromTimestampMs($timeMs, self::TZ);
                        if ($evWib->gt($nowWib->copy()->addMinutes(2))) {
                            $evWib = $nowWib->copy();
                        }
                    } else {
                        $evWib = $nowWib->copy();
                    }

                    $evDate = $evWib->format('Y-m-d');
                    $evStr = $evWib->format('Y-m-d H:i:s');

                    if (!isset($entriesByDate[$evDate])) {
                        $entriesByDate[$evDate] = [];
                        foreach (PrefixTrackerEntry::where('tracked_date', $evDate)->get() as $otherEntry) {
                            $entriesByDate[$evDate][$otherEntry->service . '|' . $otherEntry->prefix_range] = $otherEntry;
                        }
                    }

                    $entry = $this->findBestMatchingEntry($entriesByDate[$evDate], $service, $numInfo['leading_digits']);

                    $evCountry = trim((string) ($ev['country'] ?? 'Unknown')) ?: 'Unknown';
                    $evOperator = trim((string) ($ev['operator'] ?? 'Mobile')) ?: 'Mobile';
                    $evIso = trim((string) ($ev['iso'] ?? 'UN')) ?: 'UN';
                    if ($evCountry === 'Unknown') {
                        [$fbCountry, $fbOp, $fbIso] = $this->zenex->resolveGeoFromRange($numInfo['leading_digits']);
                        $evCountry = $fbCountry;
                        if ($evOperator === 'Mobile') {
                            $evOperator = $fbOp;
                        }
                        if ($evIso === 'UN') {
                            $evIso = $fbIso;
                        }
                    }

                    if (!$entry) {
                        $digitsPrefix = strlen($numInfo['leading_digits']) >= 6
                            ? substr($numInfo['leading_digits'], 0, 6)
                            : $numInfo['leading_digits'];
                        $prefixRange = $digitsPrefix . 'XXX';
                        $aggKey = $service . '|' . $prefixRange;

                        $entry = $entriesByDate[$evDate][$aggKey] ?? null;
                        if (!$entry) {
                            $entry = PrefixTrackerEntry::create([
                                'tracked_date' => $evDate,
                                'service' => $service,
                                'prefix_range' => $prefixRange,
                                'digits_prefix' => $digitsPrefix,
                                'country' => $evCountry,
                                'iso' => $evIso,
                                'operator' => $evOperator,
                                'tag' => 'Live Broadcast',
                                'source' => 'global-broadcast',
                                'api_hits' => 0,
                                'broadcast_hits' => 1,
                                'total_hits' => 1,
                                'captured_numbers_count' => 0,
                                'full_numbers_count' => 0,
                                'sample_otp' => $otpText !== '' ? mb_substr($otpText, 0, 250) : null,
                                'sample_otp_code' => $otpCode ? mb_substr((string) $otpCode, 0, 24) : null,
                                'is_currently_active' => true,
                                'first_detected_at' => $evStr,
                                'last_detected_at' => $evStr,
                                'last_seen_active_at' => $evStr,
                            ]);
                            $entriesByDate[$evDate][$aggKey] = $entry;
                            $newPrefixes++;
                        }
                    } else {
                        $entry->broadcast_hits = (int) $entry->broadcast_hits + 1;
                        $entry->total_hits = max((int) $entry->api_hits, (int) $entry->total_hits + 1);
                        $entry->is_currently_active = true;
                        $entry->last_seen_active_at = $nowStr;
                        if ($entry->source === 'active-ranges') {
                            $entry->source = 'both';
                        }
                        if ($evCountry !== 'Unknown' && $evCountry !== 'International') {
                            $entry->country = $evCountry;
                        }
                        if ($evIso !== 'UN') {
                            $entry->iso = $evIso;
                        }
                        if ($evOperator !== '' && $evOperator !== 'Mobile' && $evOperator !== 'Mobile Carrier') {
                            $entry->operator = $evOperator;
                        }
                        if ($otpText !== '') {
                            $entry->sample_otp = mb_substr($otpText, 0, 250);
                        }
                        if ($otpCode) {
                            $entry->sample_otp_code = mb_substr((string) $otpCode, 0, 24);
                        }
                        if (strcmp($evStr, (string) $entry->first_detected_at) < 0) {
                            $entry->first_detected_at = $evStr;
                        }
                        if (strcmp($evStr, (string) $entry->last_detected_at) > 0) {
                            $entry->last_detected_at = $evStr;
                        }
                        $entry->save();
                    }

                    // Save ANY number that contains more digits/detail than its base prefix!
                    $basePrefixLen = strlen($entry->digits_prefix) > 0 ? min(6, strlen($entry->digits_prefix)) : 6;
                    $hasMoreThanPrefix = $numInfo['is_full_number']
                        || strlen($numInfo['leading_digits']) > strlen($entry->digits_prefix)
                        || strlen($numInfo['clean_digits']) > strlen($entry->digits_prefix)
                        || strlen($numInfo['clean_digits']) > $basePrefixLen;

                    if ($hasMoreThanPrefix) {
                        $created = $this->upsertCapturedNumber(
                            entry: $entry,
                            trackedDate: $evDate,
                            numInfo: $numInfo,
                            basePrefixLen: strlen($entry->digits_prefix),
                            country: $entry->country,
                            iso: $entry->iso,
                            operator: $entry->operator,
                            otpCode: $otpCode ? (string) $otpCode : null,
                            otpPreview: $otpText !== '' ? $otpText : null,
                            detectedAtStr: $evStr,
                            incrementHitOnExisting: true
                        );
                        if ($created) {
                            $newNumbers++;
                        }
                        $dirtyEntryIds[$entry->id] = $entry;
                    }

                    if ($evId !== '') {
                        $seenLookup[$evId] = true;
                        $seenIds[] = $evId;
                    }
                }

                // Refresh denormalized counts & latest sample_number on touched entries
                foreach ($dirtyEntryIds as $entryId => $touchedEntry) {
                    $stats = PrefixTrackerNumber::where('entry_id', $entryId)
                        ->selectRaw('COUNT(*) as total_cnt, SUM(CASE WHEN is_full_number = 1 THEN 1 ELSE 0 END) as full_cnt')
                        ->first();
                    $latestNum = PrefixTrackerNumber::where('entry_id', $entryId)
                        ->orderByDesc('is_full_number')
                        ->orderByDesc('last_detected_at')
                        ->value('raw_number');

                    $touchedEntry->captured_numbers_count = (int) ($stats->total_cnt ?? 0);
                    $touchedEntry->full_numbers_count = (int) ($stats->full_cnt ?? 0);
                    if ($latestNum) {
                        $touchedEntry->sample_number = $latestNum;
                    }
                    $touchedEntry->save();
                }
            });
        } catch (\Throwable $e) {
            Log::error('V3RNET PrefixTrackerService syncCycle DB error', ['error' => $e->getMessage()]);
        }

        if (count($seenIds) > self::MAX_SEEN_IDS) {
            $seenIds = array_slice(array_values(array_unique($seenIds)), -self::MAX_SEEN_IDS);
        }
        Cache::put(self::SEEN_IDS_CACHE_KEY, $seenIds, now()->addHours(48));

        $durationMs = max(1, (int) round((microtime(true) - $startedAt) * 1000));
        $state = $this->getOrCreateState();
        $state->update([
            'last_synced_at' => $nowStr,
            'cycle_count' => (int) $state->cycle_count + 1,
            'last_duration_ms' => $durationMs,
            'active_ranges_ok' => $rangesOk,
            'global_broadcast_ok' => $broadcastOk,
            'active_ranges_count' => count($rawRanges),
            'broadcast_events_count' => count($rawEvents),
            'last_new_prefixes' => $newPrefixes,
            'last_new_numbers' => $newNumbers,
            'last_trigger' => mb_substr($trigger, 0, 32),
            'last_message' => mb_substr((string) ($pulled['message'] ?? 'OK'), 0, 250),
        ]);

        return [
            'synced' => true,
            'date_wib' => $todayDate,
            'synced_at_wib' => $nowWib->format('H:i:s'),
            'cycle_count' => (int) $state->cycle_count,
            'duration_ms' => $durationMs,
            'ranges_ok' => $rangesOk,
            'broadcast_ok' => $broadcastOk,
            'active_ranges_count' => count($rawRanges),
            'broadcast_events_count' => count($rawEvents),
            'new_prefixes' => $newPrefixes,
            'new_numbers' => $newNumbers,
        ];
    }

    /**
     * Builds the complete real-time JSON/Inertia payload for a selected WIB date.
     */
    public function getDailySnapshot(?string $requestedDate = null): array
    {
        $nowWib = Carbon::now(self::TZ);
        $todayWib = $nowWib->format('Y-m-d');
        $fiveMinAgoStr = $nowWib->copy()->subMinutes(5)->format('Y-m-d H:i:s');

        $selectedDate = ($requestedDate && preg_match('/^\d{4}-\d{2}-\d{2}$/', $requestedDate))
            ? $requestedDate
            : $todayWib;

        if (!$this->tablesReady()) {
            return $this->emptySnapshot($selectedDate, $todayWib, $nowWib, 'Migration required: run php artisan migrate --force');
        }

        try {
            $state = $this->getOrCreateState();

        // Available daily recap dates (up to 30 recent days)
        $dateRows = PrefixTrackerEntry::query()
            ->selectRaw('tracked_date, COUNT(*) as prefixes_count, SUM(captured_numbers_count) as numbers_count, SUM(total_hits) as total_hits')
            ->groupBy('tracked_date')
            ->orderByDesc('tracked_date')
            ->limit(30)
            ->get();

        $availableDates = [];
        $hasToday = false;
        foreach ($dateRows as $dr) {
            $dStr = Carbon::parse((string) $dr->tracked_date)->format('Y-m-d');
            if ($dStr === $todayWib) {
                $hasToday = true;
            }
            $availableDates[] = [
                'date' => $dStr,
                'label' => $this->formatDateLabel($dStr, $todayWib),
                'prefixes_count' => (int) $dr->prefixes_count,
                'numbers_count' => (int) $dr->numbers_count,
                'total_hits' => (int) $dr->total_hits,
                'is_today' => $dStr === $todayWib,
            ];
        }
        if (!$hasToday) {
            array_unshift($availableDates, [
                'date' => $todayWib,
                'label' => $this->formatDateLabel($todayWib, $todayWib),
                'prefixes_count' => 0,
                'numbers_count' => 0,
                'total_hits' => 0,
                'is_today' => true,
            ]);
        }

        // Load all prefix entries for the selected date + their captured numbers
        $entriesCollection = PrefixTrackerEntry::with(['numbers' => function ($q) {
            $q->orderByDesc('is_full_number')
                ->orderByDesc('last_detected_at')
                ->limit(50);
        }])
            ->where('tracked_date', $selectedDate)
            ->orderByDesc('total_hits')
            ->orderByDesc('last_detected_at')
            ->get();

        $entries = [];
        $serviceStats = [];
        $countryStats = [];
        $totalHits = 0;
        $totalBroadcastHits = 0;
        $activeNowCount = 0;
        $newLast5mCount = 0;
        $earliestFirst = null;
        $latestLast = null;

        foreach ($entriesCollection as $e) {
            $firstStr = (string) $e->first_detected_at;
            $lastStr = (string) $e->last_detected_at;
            $firstTime = strlen($firstStr) >= 19 ? substr($firstStr, 11, 8) : $firstStr;
            $lastTime = strlen($lastStr) >= 19 ? substr($lastStr, 11, 8) : $lastStr;

            if ($earliestFirst === null || strcmp($firstTime, $earliestFirst) < 0) {
                $earliestFirst = $firstTime;
            }
            if ($latestLast === null || strcmp($lastTime, $latestLast) > 0) {
                $latestLast = $lastTime;
            }

            $isNew = $selectedDate === $todayWib && strcmp($firstStr, $fiveMinAgoStr) >= 0;
            $isRecentHit = $selectedDate === $todayWib && strcmp($lastStr, $fiveMinAgoStr) >= 0;

            if ($e->is_currently_active) {
                $activeNowCount++;
            }
            if ($isNew) {
                $newLast5mCount++;
            }

            $totalHits += (int) $e->total_hits;
            $totalBroadcastHits += (int) $e->broadcast_hits;

            $svc = $e->service;
            if (!isset($serviceStats[$svc])) {
                $serviceStats[$svc] = [
                    'service' => $svc,
                    'prefixes_count' => 0,
                    'numbers_count' => 0,
                    'total_hits' => 0,
                    'digits_list' => [],
                ];
            }
            $serviceStats[$svc]['prefixes_count']++;
            $serviceStats[$svc]['numbers_count'] += (int) $e->captured_numbers_count;
            $serviceStats[$svc]['total_hits'] += (int) $e->total_hits;
            if ($e->digits_prefix !== '') {
                $serviceStats[$svc]['digits_list'][$e->digits_prefix] = '+' . $e->digits_prefix;
            }

            $cKey = strtoupper($e->country ?: 'International');
            if (!isset($countryStats[$cKey])) {
                $countryStats[$cKey] = [
                    'country' => $e->country ?: 'International',
                    'iso' => $e->iso ?: 'UN',
                    'prefixes_count' => 0,
                    'numbers_count' => 0,
                    'total_hits' => 0,
                ];
            }
            $countryStats[$cKey]['prefixes_count']++;
            $countryStats[$cKey]['numbers_count'] += (int) $e->captured_numbers_count;
            $countryStats[$cKey]['total_hits'] += (int) $e->total_hits;
            if ($countryStats[$cKey]['iso'] === 'UN' && $e->iso && $e->iso !== 'UN') {
                $countryStats[$cKey]['iso'] = $e->iso;
            }

            $mappedNums = [];
            foreach ($e->numbers as $n) {
                $nfStr = (string) $n->first_detected_at;
                $nlStr = (string) $n->last_detected_at;
                $mappedNums[] = [
                    'id' => $n->id,
                    'raw_number' => $n->raw_number,
                    'leading_digits' => $n->leading_digits,
                    'clean_digits' => $n->clean_digits,
                    'extra_digits' => (int) $n->extra_digits,
                    'is_full_number' => (bool) $n->is_full_number,
                    'hits_count' => (int) $n->hits_count,
                    'otp_code' => $n->otp_code,
                    'otp_preview' => $n->otp_preview,
                    'first_time' => strlen($nfStr) >= 19 ? substr($nfStr, 11, 8) : $nfStr,
                    'last_time' => strlen($nlStr) >= 19 ? substr($nlStr, 11, 8) : $nlStr,
                    'is_new' => $selectedDate === $todayWib && strcmp($nfStr, $fiveMinAgoStr) >= 0,
                ];
            }

            $entries[] = [
                'id' => $e->id,
                'tracked_date' => $selectedDate,
                'service' => $e->service,
                'prefix_range' => $e->prefix_range,
                'digits_prefix' => $e->digits_prefix,
                'copy_prefix' => '+' . $e->digits_prefix,
                'country' => $e->country,
                'iso' => $e->iso,
                'operator' => $e->operator,
                'tag' => $e->tag,
                'source' => $e->source,
                'api_hits' => (int) $e->api_hits,
                'broadcast_hits' => (int) $e->broadcast_hits,
                'total_hits' => (int) $e->total_hits,
                'captured_numbers_count' => (int) $e->captured_numbers_count,
                'full_numbers_count' => (int) $e->full_numbers_count,
                'sample_number' => $e->sample_number,
                'sample_otp' => $e->sample_otp,
                'sample_otp_code' => $e->sample_otp_code,
                'is_currently_active' => (bool) $e->is_currently_active,
                'is_new' => $isNew,
                'is_recent_hit' => $isRecentHit,
                'first_detected_at' => $firstStr,
                'last_detected_at' => $lastStr,
                'first_time_wib' => $firstTime,
                'last_time_wib' => $lastTime,
                'duration_label' => $this->formatDurationBetween($firstStr, $lastStr),
                'numbers' => $mappedNums,
            ];
        }

        // Dedicated flat stream of captured numbers (> prefix) for the "Captured Numbers" view tab
        $numbersRows = PrefixTrackerNumber::where('tracked_date', $selectedDate)
            ->orderByDesc('last_detected_at')
            ->limit(400)
            ->get();

        $totalNumbersCount = PrefixTrackerNumber::where('tracked_date', $selectedDate)->count();
        $fullNumbersCount = PrefixTrackerNumber::where('tracked_date', $selectedDate)
            ->where('is_full_number', true)
            ->count();

        $capturedNumbers = [];
        foreach ($numbersRows as $n) {
            $nfStr = (string) $n->first_detected_at;
            $nlStr = (string) $n->last_detected_at;
            $capturedNumbers[] = [
                'id' => $n->id,
                'entry_id' => $n->entry_id,
                'service' => $n->service,
                'prefix_range' => $n->prefix_range,
                'raw_number' => $n->raw_number,
                'leading_digits' => $n->leading_digits,
                'clean_digits' => $n->clean_digits,
                'sub_range' => strlen($n->leading_digits) >= 6 ? $n->leading_digits . 'XXX' : $n->prefix_range,
                'extra_digits' => (int) $n->extra_digits,
                'is_full_number' => (bool) $n->is_full_number,
                'country' => $n->country,
                'iso' => $n->iso,
                'operator' => $n->operator,
                'otp_code' => $n->otp_code,
                'otp_preview' => $n->otp_preview,
                'hits_count' => (int) $n->hits_count,
                'first_detected_at' => $nfStr,
                'last_detected_at' => $nlStr,
                'first_time_wib' => strlen($nfStr) >= 19 ? substr($nfStr, 11, 8) : $nfStr,
                'last_time_wib' => strlen($nlStr) >= 19 ? substr($nlStr, 11, 8) : $nlStr,
                'is_new' => $selectedDate === $todayWib && strcmp($nfStr, $fiveMinAgoStr) >= 0,
            ];
        }

        // Format service breakdown (prioritizing TELEGRAM, WHATSAPP, INSTAGRAM, etc.)
        $serviceBreakdown = array_values(array_map(function (array $row) {
            return [
                'service' => $row['service'],
                'prefixes_count' => $row['prefixes_count'],
                'numbers_count' => $row['numbers_count'],
                'total_hits' => $row['total_hits'],
                'copy_prefixes' => implode(',', array_values($row['digits_list'])),
            ];
        }, $serviceStats));

        usort($serviceBreakdown, function (array $a, array $b) {
            $pa = self::PRIORITY_SERVICES[$a['service']] ?? 99;
            $pb = self::PRIORITY_SERVICES[$b['service']] ?? 99;
            if ($pa !== $pb) {
                return $pa <=> $pb;
            }
            return $b['total_hits'] <=> $a['total_hits'];
        });

        // Format top countries
        $countryList = array_values($countryStats);
        usort($countryList, static fn ($a, $b) => $b['total_hits'] <=> $a['total_hits']);
        $countryHitsDenom = max(1, array_sum(array_column($countryList, 'total_hits')));
        $topCountries = array_map(static function (array $c) use ($countryHitsDenom) {
            $c['percent'] = round(($c['total_hits'] / $countryHitsDenom) * 100, 1);
            return $c;
        }, array_slice($countryList, 0, 8));

        // Engine sync timing
        $secondsSinceSync = null;
        $lastSyncedWib = null;
        if ($state->last_synced_at !== null) {
            $ls = Carbon::parse((string) $state->last_synced_at, self::TZ);
            $secondsSinceSync = max(0, (int) $ls->diffInSeconds($nowWib, false));
            $lastSyncedWib = $ls->format('H:i:s');
        }

        return [
            'ok' => true,
            'selected_date' => $selectedDate,
            'today_wib' => $todayWib,
            'now_wib' => $nowWib->format('H:i:s'),
            'available_dates' => $availableDates,
            'engine' => [
                'standby_interval_sec' => self::DEFAULT_INTERVAL_SECONDS,
                'last_synced_at' => $state->last_synced_at ? (string) $state->last_synced_at : null,
                'last_synced_wib' => $lastSyncedWib ?? '--:--:--',
                'seconds_since_sync' => $secondsSinceSync ?? 0,
                'next_sync_in_sec' => $secondsSinceSync !== null
                    ? max(0, self::DEFAULT_INTERVAL_SECONDS - min(self::DEFAULT_INTERVAL_SECONDS, $secondsSinceSync))
                    : 0,
                'cycle_count' => (int) $state->cycle_count,
                'last_duration_ms' => (int) $state->last_duration_ms,
                'active_ranges_ok' => (bool) $state->active_ranges_ok,
                'global_broadcast_ok' => (bool) $state->global_broadcast_ok,
                'last_new_prefixes' => (int) $state->last_new_prefixes,
                'last_new_numbers' => (int) $state->last_new_numbers,
                'last_trigger' => (string) $state->last_trigger,
                'last_message' => (string) ($state->last_message ?? 'Standby Ready'),
            ],
            'summary' => [
                'total_prefixes' => count($entries),
                'active_now_prefixes' => $activeNowCount,
                'new_last_5m' => $newLast5mCount,
                'total_hits' => $totalHits,
                'total_broadcast_hits' => $totalBroadcastHits,
                'captured_numbers_count' => $totalNumbersCount,
                'full_numbers_count' => $fullNumbersCount,
                'extended_numbers_count' => max(0, $totalNumbersCount - $fullNumbersCount),
                'unique_services' => count($serviceBreakdown),
                'unique_countries' => count($countryList),
                'first_activity_wib' => $earliestFirst ?? '--:--:--',
                'last_activity_wib' => $latestLast ?? '--:--:--',
            ],
            'service_breakdown' => $serviceBreakdown,
            'top_countries' => $topCountries,
            'entries' => $entries,
            'captured_numbers' => $capturedNumbers,
        ];
        } catch (\Throwable $e) {
            Log::error('V3RNET PrefixTrackerService getDailySnapshot error', [
                'error' => $e->getMessage(),
                'trace' => substr($e->getTraceAsString(), 0, 1200),
            ]);
            return $this->emptySnapshot($selectedDate, $todayWib, $nowWib, 'Database query error: ' . $e->getMessage());
        }
    }

    private function tablesReady(): bool
    {
        try {
            return Schema::hasTable('prefix_tracker_entries')
                && Schema::hasTable('prefix_tracker_numbers')
                && Schema::hasTable('prefix_tracker_states');
        } catch (\Throwable) {
            return false;
        }
    }

    private function emptySnapshot(string $selectedDate, string $todayWib, Carbon $nowWib, string $message): array
    {
        return [
            'ok' => false,
            'selected_date' => $selectedDate,
            'today_wib' => $todayWib,
            'now_wib' => $nowWib->format('H:i:s'),
            'available_dates' => [
                [
                    'date' => $todayWib,
                    'label' => $this->formatDateLabel($todayWib, $todayWib),
                    'prefixes_count' => 0,
                    'numbers_count' => 0,
                    'total_hits' => 0,
                    'is_today' => true,
                ],
            ],
            'engine' => [
                'standby_interval_sec' => self::DEFAULT_INTERVAL_SECONDS,
                'last_synced_at' => null,
                'last_synced_wib' => '--:--:--',
                'seconds_since_sync' => 0,
                'next_sync_in_sec' => self::DEFAULT_INTERVAL_SECONDS,
                'cycle_count' => 0,
                'last_duration_ms' => 0,
                'active_ranges_ok' => false,
                'global_broadcast_ok' => false,
                'last_new_prefixes' => 0,
                'last_new_numbers' => 0,
                'last_trigger' => 'error',
                'last_message' => $message,
            ],
            'summary' => [
                'total_prefixes' => 0,
                'active_now_prefixes' => 0,
                'new_last_5m' => 0,
                'total_hits' => 0,
                'total_broadcast_hits' => 0,
                'captured_numbers_count' => 0,
                'full_numbers_count' => 0,
                'extended_numbers_count' => 0,
                'unique_services' => 0,
                'unique_countries' => 0,
                'first_activity_wib' => '--:--:--',
                'last_activity_wib' => '--:--:--',
            ],
            'service_breakdown' => [],
            'top_countries' => [],
            'entries' => [],
            'captured_numbers' => [],
        ];
    }

    /**
     * Builds a comprehensive downloadable .txt daily recap for a given WIB date (and optional service filter).
     */
    public function exportDailyTxt(string $dateWib, ?string $serviceFilter = null): string
    {
        $snapshot = $this->getDailySnapshot($dateWib);
        $filterUpper = $serviceFilter ? strtoupper(trim($serviceFilter)) : 'ALL';
        $nowLabel = Carbon::now(self::TZ)->format('Y-m-d H:i:s');

        $entries = $snapshot['entries'];
        $numbers = $snapshot['captured_numbers'];

        if ($filterUpper !== '' && $filterUpper !== 'ALL') {
            $entries = array_values(array_filter($entries, static fn ($e) => $e['service'] === $filterUpper));
            $numbers = array_values(array_filter($numbers, static fn ($n) => $n['service'] === $filterUpper));
        }

        $sep = str_repeat('=', 96);
        $thin = str_repeat('-', 96);

        $lines = [
            $sep,
            "  V3RNET DAILY PREFIX & NUMBER TRACKER RECAP — {$snapshot['selected_date']} (WIB / UTC+7)",
            "  Diekspor pada         : {$nowLabel} WIB",
            "  Filter Layanan        : {$filterUpper}",
            "  Total Prefix Unik     : " . count($entries),
            "  Total Nomor (>Prefix) : " . count($numbers) . " (Full: {$snapshot['summary']['full_numbers_count']} | Extended/Sub: {$snapshot['summary']['extended_numbers_count']})",
            "  Total Hits            : " . number_format($snapshot['summary']['total_hits']),
            "  Window Aktivitas WIB  : {$snapshot['summary']['first_activity_wib']} s/d {$snapshot['summary']['last_activity_wib']}",
            $sep,
            '',
        ];

        // Group entries by service
        $byService = [];
        foreach ($entries as $e) {
            $byService[$e['service']][] = $e;
        }

        $numbersByService = [];
        foreach ($numbers as $n) {
            $numbersByService[$n['service']][] = $n;
        }

        if (empty($byService)) {
            $lines[] = '  (Belum ada data terekam pada tanggal/filter ini)';
            $lines[] = '';
            return implode("\n", $lines);
        }

        foreach ($byService as $svc => $svcEntries) {
            $svcHits = array_sum(array_column($svcEntries, 'total_hits'));
            $svcNums = $numbersByService[$svc] ?? [];

            $lines[] = "[ {$svc} ] — " . count($svcEntries) . ' Prefix | ' . count($svcNums) . ' Nomor (>Prefix) | ' . number_format($svcHits) . ' Total Hits';
            $lines[] = $thin;
            $lines[] = sprintf(
                '  %-4s %-16s %-26s %8s %6s  %-10s %-10s %-16s',
                'NO',
                'PREFIX RANGE',
                'COUNTRY (CARRIER)',
                'HITS',
                'NUMS',
                'MULAI WIB',
                'LAST WIB',
                'SAMPLE NOMOR'
            );
            $lines[] = $thin;

            $copyPrefixes = [];
            foreach ($svcEntries as $idx => $item) {
                $geo = mb_substr("{$item['country']} ({$item['operator']})", 0, 25);
                $sample = $item['sample_number'] ?: '-';
                $lines[] = sprintf(
                    '  %-4d %-16s %-26s %8d %6d  %-10s %-10s %-16s',
                    $idx + 1,
                    $item['prefix_range'],
                    $geo,
                    $item['total_hits'],
                    $item['captured_numbers_count'],
                    $item['first_time_wib'],
                    $item['last_time_wib'],
                    $sample
                );
                if ($item['digits_prefix'] !== '') {
                    $copyPrefixes[$item['digits_prefix']] = '+' . $item['digits_prefix'];
                }
            }

            $lines[] = '';
            $lines[] = "  COPY PREFIX ({$svc}):";
            $lines[] = '  ' . implode(',', array_values($copyPrefixes));

            if (!empty($svcNums)) {
                $lines[] = '';
                $lines[] = "  NOMOR TERTANGKAP LEBIH DARI PREFIX ({$svc} — " . count($svcNums) . ' nomor):';
                foreach ($svcNums as $nIdx => $numRow) {
                    $kind = $numRow['is_full_number'] ? 'FULL' : "+{$numRow['extra_digits']}D";
                    $otpInfo = $numRow['otp_code'] ? " | OTP: {$numRow['otp_code']}" : '';
                    $lines[] = sprintf(
                        '    %3d. %-18s [%-5s] | Prefix: %-12s | Hits: %-3d | %s -> %s WIB | %s (%s)%s',
                        $nIdx + 1,
                        $numRow['raw_number'],
                        $kind,
                        $numRow['prefix_range'],
                        $numRow['hits_count'],
                        $numRow['first_time_wib'],
                        $numRow['last_time_wib'],
                        $numRow['country'],
                        $numRow['operator'],
                        $otpInfo
                    );
                }

                $fullCopy = array_values(array_map(static fn ($n) => $n['raw_number'], $svcNums));
                $lines[] = '';
                $lines[] = "  COPY NOMOR ({$svc}):";
                $lines[] = '  ' . implode(',', $fullCopy);
            }

            $lines[] = '';
            $lines[] = $sep;
            $lines[] = '';
        }

        return implode("\n", $lines);
    }

    public function classifyService(string $rawService, string $otpText = ''): string
    {
        $s = strtolower(trim($rawService));
        $otp = strtolower(trim($otpText));

        if (
            str_contains($s, 'telegram')
            || $s === 'tg'
            || str_starts_with($s, 'tg ')
            || str_contains($s, 'tele')
            || str_contains($otp, 'telegram')
            || str_contains($otp, 't.me/')
            || str_contains($otp, 'login code:')
            || str_contains($otp, 'do not give this code to anyone')
            || str_contains($otp, 'even if they say they are from')
        ) {
            return 'TELEGRAM';
        }
        if (
            str_contains($s, 'whatsapp')
            || $s === 'wa'
            || str_contains($otp, 'whatsapp')
            || str_contains($otp, 'whatsapp code')
            || str_contains($otp, 'tap this link to verify')
            || str_contains($otp, 'wa.me/')
        ) {
            return 'WHATSAPP';
        }
        if (str_contains($s, 'instagram') || str_contains($otp, 'instagram') || str_contains($otp, 'ig.me/')) {
            return 'INSTAGRAM';
        }
        if (
            str_contains($s, 'facebook')
            || str_contains($otp, 'facebook')
            || str_contains($otp, 'fb.me/')
            || preg_match('/\bfb-\d{4,8}\b/i', $otp)
        ) {
            return 'FACEBOOK';
        }
        if (str_contains($s, 'tiktok') || str_contains($otp, 'tiktok')) {
            return 'TIKTOK';
        }
        if (
            str_contains($s, 'google')
            || str_contains($s, 'gmail')
            || str_contains($s, 'youtube')
            || str_contains($otp, 'google verification')
            || preg_match('/\bg-\d{6}\b/i', $otp)
        ) {
            return 'GOOGLE';
        }
        if (str_contains($s, 'discord') || str_contains($otp, 'discord')) {
            return 'DISCORD';
        }
        if (str_contains($s, 'twitter') || $s === 'x' || str_contains($otp, 'x.com')) {
            return 'TWITTER';
        }
        if (str_contains($s, 'viber') || str_contains($otp, 'viber')) {
            return 'VIBER';
        }
        if ($s === 'imo' || preg_match('/\bimo\b/i', $otp)) {
            return 'IMO';
        }
        if (str_contains($s, 'shopee') || str_contains($otp, 'shopee')) {
            return 'SHOPEE';
        }
        if ($s === 'line' || str_contains($otp, 'line verification')) {
            return 'LINE';
        }

        $cleaned = trim((string) preg_replace('/\*+/', '', $rawService));
        if ($cleaned === '') {
            return 'OTHER';
        }

        return mb_substr(strtoupper($cleaned), 0, 50);
    }

    /**
     * Parses any raw number / range string into structured prefix & full-number metadata.
     */
    public function analyzeRawNumber(string $rawNumber): array
    {
        $compact = strtoupper(preg_replace('/[\s\-().]+/', '', trim($rawNumber)) ?? '');
        $withoutPlus = ltrim($compact, '+');

        $leadingDigits = '';
        if (preg_match('/^(\d+)/', $withoutPlus, $m)) {
            $leadingDigits = $m[1];
        }

        $cleanDigits = preg_replace('/\D+/', '', $withoutPlus) ?? '';
        $isMasked = (bool) preg_match('/[X*?]/i', $withoutPlus);
        $isFullNumber = !$isMasked && strlen($cleanDigits) >= 8;

        $display = $withoutPlus !== ''
            ? ('+' . $withoutPlus)
            : '';

        return [
            'compact' => $compact,
            'display' => mb_substr($display, 0, 48),
            'leading_digits' => mb_substr($leadingDigits, 0, 32),
            'clean_digits' => mb_substr($cleanDigits, 0, 32),
            'is_masked' => $isMasked,
            'is_full_number' => $isFullNumber,
        ];
    }

    private function findBestMatchingEntry(array $dateMap, string $service, string $leadingDigits): ?PrefixTrackerEntry
    {
        if ($leadingDigits === '') {
            return null;
        }

        $best = null;
        $bestLen = 0;

        foreach ($dateMap as $entry) {
            if ($entry->service !== $service || $entry->digits_prefix === '') {
                continue;
            }
            $pLen = strlen($entry->digits_prefix);
            if ($pLen >= 3 && str_starts_with($leadingDigits, $entry->digits_prefix) && $pLen > $bestLen) {
                $best = $entry;
                $bestLen = $pLen;
            }
        }

        return $best;
    }

    private function upsertCapturedNumber(
        PrefixTrackerEntry $entry,
        string $trackedDate,
        array $numInfo,
        int $basePrefixLen,
        string $country,
        string $iso,
        string $operator,
        ?string $otpCode,
        ?string $otpPreview,
        string $detectedAtStr,
        bool $incrementHitOnExisting
    ): bool {
        $display = $numInfo['display'];
        if ($display === '') {
            return false;
        }

        $extraDigits = max(0, strlen($numInfo['clean_digits']) - max(1, $basePrefixLen));

        $existing = PrefixTrackerNumber::where('tracked_date', $trackedDate)
            ->where('service', $entry->service)
            ->where('raw_number', $display)
            ->first();

        if (!$existing) {
            PrefixTrackerNumber::create([
                'entry_id' => $entry->id,
                'tracked_date' => $trackedDate,
                'service' => $entry->service,
                'prefix_range' => $entry->prefix_range,
                'raw_number' => $display,
                'leading_digits' => $numInfo['leading_digits'],
                'clean_digits' => $numInfo['clean_digits'],
                'extra_digits' => min(255, $extraDigits),
                'is_full_number' => $numInfo['is_full_number'],
                'country' => $country,
                'iso' => $iso,
                'operator' => $operator,
                'otp_code' => $otpCode ? mb_substr($otpCode, 0, 24) : null,
                'otp_preview' => $otpPreview ? mb_substr($otpPreview, 0, 250) : null,
                'hits_count' => 1,
                'first_detected_at' => $detectedAtStr,
                'last_detected_at' => $detectedAtStr,
            ]);
            return true;
        }

        $dirty = false;
        if ($incrementHitOnExisting) {
            $existing->hits_count = (int) $existing->hits_count + 1;
            $dirty = true;
        }
        if ($otpCode) {
            $existing->otp_code = mb_substr($otpCode, 0, 24);
            $dirty = true;
        }
        if ($otpPreview) {
            $existing->otp_preview = mb_substr($otpPreview, 0, 250);
            $dirty = true;
        }
        if ($country !== 'Unknown' && $country !== 'International' && ($existing->country === 'Unknown' || $existing->country === 'International')) {
            $existing->country = $country;
            $dirty = true;
        }
        if ($iso !== 'UN' && $existing->iso === 'UN') {
            $existing->iso = $iso;
            $dirty = true;
        }
        if ($operator !== 'Mobile' && $operator !== 'Mobile Carrier' && ($existing->operator === 'Mobile' || $existing->operator === 'Mobile Carrier')) {
            $existing->operator = $operator;
            $dirty = true;
        }
        if (strcmp($detectedAtStr, (string) $existing->first_detected_at) < 0) {
            $existing->first_detected_at = $detectedAtStr;
            $dirty = true;
        }
        if (strcmp($detectedAtStr, (string) $existing->last_detected_at) > 0) {
            $existing->last_detected_at = $detectedAtStr;
            $dirty = true;
        }

        if ($dirty) {
            $existing->save();
        }

        return false;
    }

    private function getOrCreateState(): PrefixTrackerState
    {
        return PrefixTrackerState::firstOrCreate(
            ['state_key' => 'default'],
            [
                'cycle_count' => 0,
                'last_duration_ms' => 0,
                'active_ranges_ok' => false,
                'global_broadcast_ok' => false,
                'active_ranges_count' => 0,
                'broadcast_events_count' => 0,
                'last_new_prefixes' => 0,
                'last_new_numbers' => 0,
                'last_trigger' => 'init',
                'last_message' => 'Waiting for first sync',
            ]
        );
    }

    private function formatDateLabel(string $dateStr, string $todayWib): string
    {
        $dt = Carbon::createFromFormat('Y-m-d', $dateStr, self::TZ);
        $short = $dt->format('d M Y');
        if ($dateStr === $todayWib) {
            return "Hari Ini ({$short})";
        }
        if ($dateStr === Carbon::createFromFormat('Y-m-d', $todayWib, self::TZ)->subDay()->format('Y-m-d')) {
            return "Kemarin ({$short})";
        }
        return $short;
    }

    private function formatDurationBetween(string $firstStr, string $lastStr): string
    {
        try {
            $a = Carbon::parse($firstStr, self::TZ);
            $b = Carbon::parse($lastStr, self::TZ);
            $secs = max(0, (int) $a->diffInSeconds($b, false));
            if ($secs < 60) {
                return "{$secs}s";
            }
            if ($secs < 3600) {
                return floor($secs / 60) . 'm';
            }
            $hours = floor($secs / 3600);
            $mins = floor(($secs % 3600) / 60);
            return $mins > 0 ? "{$hours}h {$mins}m" : "{$hours}h";
        } catch (\Throwable) {
            return '0s';
        }
    }
}
