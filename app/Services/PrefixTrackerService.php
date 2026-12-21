<?php

namespace App\Services;

use App\Models\PrefixTrackerEntry;
use App\Models\PrefixTrackerHourlyStat;
use App\Models\PrefixTrackerNumber;
use App\Models\PrefixTrackerState;
use App\Support\PhoneCountryResolver;
use App\Support\UserTimezone;
use Carbon\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class PrefixTrackerService
{
    public const TZ = 'Asia/Jakarta';
    public const DEFAULT_INTERVAL_SECONDS = 5;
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
            $lock = Cache::lock('v3rnet_prefix_tracker_sync_lock', 10);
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
                Cache::put('v3rnet_prefix_tracker_manual_cooldown', true, now()->addSeconds(3));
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
                $hourlyBuckets = [];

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
                            $this->queueHourlyBucket(
                                buckets: $hourlyBuckets,
                                trackedDate: $todayDate,
                                hourWib: (int) $nowWib->format('G'),
                                minuteWib: (int) $nowWib->format('i'),
                                entry: $entry,
                                apiDelta: max(1, (int) $item['hits']),
                                otpDelta: 0,
                                numDelta: 0,
                                hitAtStr: $nowStr,
                                sampleNumber: null,
                                sampleOtpCode: null
                            );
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
                                $this->queueHourlyBucket(
                                    buckets: $hourlyBuckets,
                                    trackedDate: $todayDate,
                                    hourWib: (int) $nowWib->format('G'),
                                    minuteWib: (int) $nowWib->format('i'),
                                    entry: $entry,
                                    apiDelta: $delta,
                                    otpDelta: 0,
                                    numDelta: 0,
                                    hitAtStr: $nowStr,
                                    sampleNumber: null,
                                    sampleOtpCode: null
                                );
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

                    $created = false;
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

                    $sampleNumForHour = ($numInfo['is_full_number'] && $numInfo['clean_digits'] !== '')
                        ? $numInfo['clean_digits']
                        : ($hasMoreThanPrefix ? $numInfo['display'] : null);

                    $this->queueHourlyBucket(
                        buckets: $hourlyBuckets,
                        trackedDate: $evDate,
                        hourWib: (int) $evWib->format('G'),
                        minuteWib: (int) $evWib->format('i'),
                        entry: $entry,
                        apiDelta: 0,
                        otpDelta: 1,
                        numDelta: $created ? 1 : 0,
                        hitAtStr: $evStr,
                        sampleNumber: $sampleNumForHour,
                        sampleOtpCode: $otpCode ? (string) $otpCode : null
                    );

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

                $this->flushHourlyBuckets($hourlyBuckets);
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
    public function getDailySnapshot(?string $requestedDate = null, string $displayTz = self::TZ): array
    {
        $tzMeta = UserTimezone::meta($displayTz);
        $tzName = $tzMeta['tz'];
        $nowWib = Carbon::now(self::TZ);
        $nowLocal = Carbon::now($tzName);
        $todayWib = $nowWib->format('Y-m-d');
        $fiveMinAgoStr = $nowWib->copy()->subMinutes(5)->format('Y-m-d H:i:s');

        $selectedDate = ($requestedDate && preg_match('/^\d{4}-\d{2}-\d{2}$/', $requestedDate))
            ? $requestedDate
            : $todayWib;

        if (!$this->tablesReady()) {
            return $this->emptySnapshot($selectedDate, $todayWib, $nowLocal, 'Migration required: run php artisan migrate --force', $tzMeta);
        }

        try {
            $state = $this->getOrCreateState();

        // Available daily recap dates (up to 60 recent days)
        $dateRows = PrefixTrackerEntry::query()
            ->selectRaw('tracked_date, COUNT(*) as prefixes_count, SUM(captured_numbers_count) as numbers_count, SUM(total_hits) as total_hits')
            ->groupBy('tracked_date')
            ->orderByDesc('tracked_date')
            ->limit(60)
            ->get();

        $yesterdayWib = Carbon::createFromFormat('Y-m-d', $todayWib, self::TZ)->subDay()->format('Y-m-d');
        $availableDates = [];
        $hasToday = false;
        foreach ($dateRows as $dr) {
            $dStr = Carbon::parse((string) $dr->tracked_date)->format('Y-m-d');
            if ($dStr === $todayWib) {
                $hasToday = true;
            }
            $shortDate = Carbon::createFromFormat('Y-m-d', $dStr, self::TZ)->format('d M');
            $availableDates[] = [
                'date' => $dStr,
                'label' => $this->formatDateLabel($dStr, $todayWib),
                'short_date' => $shortDate,
                'day_kind' => $dStr === $todayWib ? 'today' : ($dStr === $yesterdayWib ? 'yesterday' : 'archive'),
                'prefixes_count' => (int) $dr->prefixes_count,
                'numbers_count' => (int) $dr->numbers_count,
                'total_hits' => (int) $dr->total_hits,
                'is_today' => $dStr === $todayWib,
            ];
        }
        if (!$hasToday) {
            $shortToday = Carbon::createFromFormat('Y-m-d', $todayWib, self::TZ)->format('d M');
            array_unshift($availableDates, [
                'date' => $todayWib,
                'label' => $this->formatDateLabel($todayWib, $todayWib),
                'short_date' => $shortToday,
                'day_kind' => 'today',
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
        $earliestFirstRaw = null;
        $latestLastRaw = null;

        $perfMap = $this->zenex->getInternalPrefixPerformanceMap();

        foreach ($entriesCollection as $e) {
            $firstStr = (string) $e->first_detected_at;
            $lastStr = (string) $e->last_detected_at;
            $firstTime = UserTimezone::convertWibTime($firstStr, $tzName, 'H:i:s');
            $lastTime = UserTimezone::convertWibTime($lastStr, $tzName, 'H:i:s');

            if ($firstStr !== '' && ($earliestFirstRaw === null || strcmp($firstStr, $earliestFirstRaw) < 0)) {
                $earliestFirstRaw = $firstStr;
            }
            if ($lastStr !== '' && ($latestLastRaw === null || strcmp($lastStr, $latestLastRaw) > 0)) {
                $latestLastRaw = $lastStr;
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
                    'first_time' => UserTimezone::convertWibTime($nfStr, $tzName, 'H:i:s'),
                    'last_time' => UserTimezone::convertWibTime($nlStr, $tzName, 'H:i:s'),
                    'is_new' => $selectedDate === $todayWib && strcmp($nfStr, $fiveMinAgoStr) >= 0,
                ];
            }

            $perf = $this->zenex->lookupPrefixPerformance($perfMap, (string) $e->prefix_range, (string) $e->digits_prefix);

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
                'win_rate' => $perf['win_rate'] ?? null,
                'avg_otp_seconds' => $perf['avg_otp_seconds'] ?? null,
                'perf_samples' => $perf['samples'] ?? 0,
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
                'first_time_wib' => UserTimezone::convertWibTime($nfStr, $tzName, 'H:i:s'),
                'last_time_wib' => UserTimezone::convertWibTime($nlStr, $tzName, 'H:i:s'),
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
            $lastSyncedWib = $ls->copy()->setTimezone($tzName)->format('H:i:s');
        }

        $earliestFirst = $earliestFirstRaw !== null ? UserTimezone::convertWibTime($earliestFirstRaw, $tzName, 'H:i:s') : null;
        $latestLast = $latestLastRaw !== null ? UserTimezone::convertWibTime($latestLastRaw, $tzName, 'H:i:s') : null;

        return [
            'ok' => true,
            'tz_meta' => $tzMeta,
            'selected_date' => $selectedDate,
            'today_wib' => $todayWib,
            'now_wib' => $nowLocal->format('H:i:s'),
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
            return $this->emptySnapshot($selectedDate, $todayWib, $nowLocal, 'Database query error: ' . $e->getMessage(), $tzMeta);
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

    private function emptySnapshot(string $selectedDate, string $todayWib, Carbon $nowLocal, string $message, ?array $tzMeta = null): array
    {
        return [
            'ok' => false,
            'tz_meta' => $tzMeta ?? UserTimezone::meta(self::TZ),
            'selected_date' => $selectedDate,
            'today_wib' => $todayWib,
            'now_wib' => $nowLocal->format('H:i:s'),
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

    private function hourlyTableReady(): bool
    {
        try {
            return Schema::hasTable('prefix_tracker_hourly_stats');
        } catch (\Throwable) {
            return false;
        }
    }

    private function queueHourlyBucket(
        array &$buckets,
        string $trackedDate,
        int $hourWib,
        int $minuteWib,
        PrefixTrackerEntry $entry,
        int $apiDelta,
        int $otpDelta,
        int $numDelta,
        string $hitAtStr,
        ?string $sampleNumber,
        ?string $sampleOtpCode
    ): void {
        if ($apiDelta <= 0 && $otpDelta <= 0) {
            return;
        }

        $hr = max(0, min(23, $hourWib));
        $slotBit = 1 << min(11, max(0, intdiv($minuteWib, 5)));
        $key = "{$trackedDate}|{$hr}|{$entry->service}|{$entry->prefix_range}";

        if (!isset($buckets[$key])) {
            $buckets[$key] = [
                'tracked_date' => $trackedDate,
                'hour_wib' => $hr,
                'service' => (string) $entry->service,
                'prefix_range' => (string) $entry->prefix_range,
                'digits_prefix' => (string) $entry->digits_prefix,
                'country' => (string) ($entry->country ?: 'International'),
                'iso' => (string) ($entry->iso ?: 'UN'),
                'operator' => (string) ($entry->operator ?: 'Mobile Carrier'),
                'api_hits_delta' => max(0, $apiDelta),
                'otp_broadcast_hits' => max(0, $otpDelta),
                'unique_numbers_count' => max(0, $numDelta),
                'slot_5m_mask' => $slotBit,
                'sample_number' => $sampleNumber ?: $entry->sample_number,
                'sample_otp_code' => $sampleOtpCode ?: $entry->sample_otp_code,
                'first_hit_at' => $hitAtStr,
                'last_hit_at' => $hitAtStr,
            ];
            return;
        }

        $buckets[$key]['api_hits_delta'] += max(0, $apiDelta);
        $buckets[$key]['otp_broadcast_hits'] += max(0, $otpDelta);
        $buckets[$key]['unique_numbers_count'] += max(0, $numDelta);
        $buckets[$key]['slot_5m_mask'] |= $slotBit;

        if ($sampleNumber) {
            $buckets[$key]['sample_number'] = $sampleNumber;
        }
        if ($sampleOtpCode) {
            $buckets[$key]['sample_otp_code'] = $sampleOtpCode;
        }
        if (strcmp($hitAtStr, $buckets[$key]['first_hit_at']) < 0) {
            $buckets[$key]['first_hit_at'] = $hitAtStr;
        }
        if (strcmp($hitAtStr, $buckets[$key]['last_hit_at']) > 0) {
            $buckets[$key]['last_hit_at'] = $hitAtStr;
        }
    }

    private function flushHourlyBuckets(array $buckets): void
    {
        if (empty($buckets) || !$this->hourlyTableReady()) {
            return;
        }

        $dates = [];
        $hours = [];
        foreach ($buckets as $b) {
            $dates[$b['tracked_date']] = true;
            $hours[$b['hour_wib']] = true;
        }

        $existingRows = PrefixTrackerHourlyStat::query()
            ->whereIn('tracked_date', array_keys($dates))
            ->whereIn('hour_wib', array_keys($hours))
            ->get();

        $existingMap = [];
        foreach ($existingRows as $row) {
            $dStr = substr((string) $row->tracked_date, 0, 10);
            $existingMap["{$dStr}|{$row->hour_wib}|{$row->service}|{$row->prefix_range}"] = $row;
        }

        foreach ($buckets as $key => $b) {
            /** @var PrefixTrackerHourlyStat|null $row */
            $row = $existingMap[$key] ?? null;
            if (!$row) {
                PrefixTrackerHourlyStat::create([
                    'tracked_date' => $b['tracked_date'],
                    'hour_wib' => $b['hour_wib'],
                    'service' => $b['service'],
                    'prefix_range' => $b['prefix_range'],
                    'digits_prefix' => $b['digits_prefix'],
                    'country' => $b['country'],
                    'iso' => $b['iso'],
                    'operator' => $b['operator'],
                    'api_hits_delta' => $b['api_hits_delta'],
                    'otp_broadcast_hits' => $b['otp_broadcast_hits'],
                    'unique_numbers_count' => $b['unique_numbers_count'],
                    'slot_5m_mask' => $b['slot_5m_mask'],
                    'sample_number' => $b['sample_number'] ? mb_substr((string) $b['sample_number'], 0, 48) : null,
                    'sample_otp_code' => $b['sample_otp_code'] ? mb_substr((string) $b['sample_otp_code'], 0, 24) : null,
                    'first_hit_at' => $b['first_hit_at'],
                    'last_hit_at' => $b['last_hit_at'],
                ]);
                continue;
            }

            $row->api_hits_delta = (int) $row->api_hits_delta + $b['api_hits_delta'];
            $row->otp_broadcast_hits = (int) $row->otp_broadcast_hits + $b['otp_broadcast_hits'];
            $row->unique_numbers_count = (int) $row->unique_numbers_count + $b['unique_numbers_count'];
            $row->slot_5m_mask = ((int) $row->slot_5m_mask) | $b['slot_5m_mask'];

            if ($b['country'] !== 'International' && $b['country'] !== 'Unknown') {
                $row->country = $b['country'];
            }
            if ($b['iso'] !== 'UN') {
                $row->iso = $b['iso'];
            }
            if ($b['operator'] !== 'Mobile' && $b['operator'] !== 'Mobile Carrier') {
                $row->operator = $b['operator'];
            }
            if ($b['sample_number']) {
                $row->sample_number = mb_substr((string) $b['sample_number'], 0, 48);
            }
            if ($b['sample_otp_code']) {
                $row->sample_otp_code = mb_substr((string) $b['sample_otp_code'], 0, 24);
            }
            if (strcmp($b['first_hit_at'], (string) $row->first_hit_at) < 0) {
                $row->first_hit_at = $b['first_hit_at'];
            }
            if (strcmp($b['last_hit_at'], (string) $row->last_hit_at) > 0) {
                $row->last_hit_at = $b['last_hit_at'];
            }
            $row->save();
        }
    }

    private function countMaskBits(int $mask): int
    {
        $count = 0;
        $v = $mask & 0x0FFF;
        while ($v > 0) {
            $count += ($v & 1);
            $v >>= 1;
        }
        return $count;
    }

    private function resolveRepeatFullNumber(string $digitsPrefix, ?string $sampleNumber): ?string
    {
        if ($sampleNumber) {
            $clean = preg_replace('/\D+/', '', $sampleNumber) ?? '';
            if (strlen($clean) >= 8 && !preg_match('/[X*?]/i', $sampleNumber)) {
                return $clean;
            }
        }
        $cleanPrefix = preg_replace('/\D+/', '', $digitsPrefix) ?? '';
        if ($cleanPrefix === '') {
            return null;
        }
        $lastDigit = substr($cleanPrefix, -1);
        return strlen($cleanPrefix) >= 11
            ? $cleanPrefix
            : str_pad($cleanPrefix, 11, $lastDigit);
    }

    /**
     * Computes 24-hour WIB time-pattern intelligence & real-time OTP appearance probability per prefix.
     */
    public function getTimePatternAnalytics(
        int $windowDays = 7,
        string $serviceFilter = 'ALL',
        bool $includeFullNumbers = false,
        string $displayTz = self::TZ
    ): array {
        $tzMeta = UserTimezone::meta($displayTz);
        $tzName = $tzMeta['tz'];
        $tzAbbr = $tzMeta['abbr'];
        $offsetMin = (int) $tzMeta['offset_minutes_from_wib'];

        $nowWib = Carbon::now(self::TZ);
        $todayWib = $nowWib->format('Y-m-d');
        $nowLocal = Carbon::now($tzName);
        $todayLocal = $nowLocal->format('Y-m-d');
        $currentHour = (int) $nowLocal->format('G');
        $currentMinute = (int) $nowLocal->format('i');
        $nextHour = ($currentHour + 1) % 24;

        $allowedWindows = [1, 3, 7, 14, 30];
        $days = in_array($windowDays, $allowedWindows, true) ? $windowDays : 7;
        $queryStartDateWib = $nowWib->copy()->subDays($days)->format('Y-m-d');
        $localStartDate = $nowLocal->copy()->subDays($days - 1)->format('Y-m-d');
        $svcFilter = strtoupper(trim($serviceFilter)) ?: 'ALL';

        if (!$this->tablesReady()) {
            return $this->emptyAnalytics($nowLocal, $todayLocal, $currentHour, $nextHour, $days, $svcFilter, $tzMeta);
        }

        try {
            $rawRows = [];
            if ($this->hourlyTableReady()) {
                $statRows = PrefixTrackerHourlyStat::query()
                    ->where('tracked_date', '>=', $queryStartDateWib)
                    ->where('tracked_date', '<=', $todayWib)
                    ->get();

                if ($statRows->isEmpty() && PrefixTrackerEntry::where('tracked_date', '>=', $queryStartDateWib)->exists()) {
                    $rawRows = $this->deriveHourlyRowsFromEntries($queryStartDateWib, $todayWib);
                } else {
                    foreach ($statRows as $sr) {
                        $rawRows[] = [
                            'tracked_date' => substr((string) $sr->tracked_date, 0, 10),
                            'hour_wib' => (int) $sr->hour_wib,
                            'service' => (string) $sr->service,
                            'prefix_range' => (string) $sr->prefix_range,
                            'digits_prefix' => (string) $sr->digits_prefix,
                            'country' => (string) $sr->country,
                            'iso' => (string) $sr->iso,
                            'operator' => (string) $sr->operator,
                            'api_hits_delta' => (int) $sr->api_hits_delta,
                            'otp_broadcast_hits' => (int) $sr->otp_broadcast_hits,
                            'slot_5m_mask' => (int) $sr->slot_5m_mask,
                            'sample_number' => $sr->sample_number,
                            'sample_otp_code' => $sr->sample_otp_code,
                            'last_hit_at' => (string) $sr->last_hit_at,
                        ];
                    }
                }
            } else {
                $rawRows = $this->deriveHourlyRowsFromEntries($queryStartDateWib, $todayWib);
            }

            // First aggregate service counts across ALL services so the service filter pills stay populated
            $observedDatesAll = [];
            $serviceMetaMap = [];
            $grouped = [];

            foreach ($rawRows as $r) {
                $rawHr = max(0, min(23, (int) $r['hour_wib']));
                if ($offsetMin !== 0) {
                    $shiftedDt = Carbon::createFromFormat(
                        'Y-m-d H:i:s',
                        sprintf('%s %02d:00:00', $r['tracked_date'], $rawHr),
                        self::TZ
                    )->addMinutes($offsetMin);
                    $dStr = $shiftedDt->format('Y-m-d');
                    $hr = (int) $shiftedDt->format('G');
                } else {
                    $dStr = $r['tracked_date'];
                    $hr = $rawHr;
                }

                if (strcmp($dStr, $localStartDate) < 0 || strcmp($dStr, $todayLocal) > 0) {
                    continue;
                }

                $observedDatesAll[$dStr] = true;
                $svc = $r['service'];
                $pKey = "{$svc}|{$r['prefix_range']}";

                if (!isset($serviceMetaMap[$svc])) {
                    $serviceMetaMap[$svc] = [
                        'service' => $svc,
                        'prefixes' => [],
                        'otp_hits' => 0,
                        'api_hits' => 0,
                    ];
                }
                $serviceMetaMap[$svc]['prefixes'][$r['prefix_range']] = true;
                $serviceMetaMap[$svc]['otp_hits'] += $r['otp_broadcast_hits'];
                $serviceMetaMap[$svc]['api_hits'] += $r['api_hits_delta'];

                if ($svcFilter !== 'ALL' && $svc !== $svcFilter) {
                    continue;
                }

                if (!isset($grouped[$pKey])) {
                    $emptyHours = [];
                    for ($h = 0; $h < 24; $h++) {
                        $emptyHours[$h] = [
                            'days' => [],
                            'otp_days' => [],
                            'otp_hits' => 0,
                            'api_hits' => 0,
                            'slots_sum' => 0,
                            'rows_cnt' => 0,
                        ];
                    }

                    $grouped[$pKey] = [
                        'service' => $svc,
                        'prefix_range' => $r['prefix_range'],
                        'digits_prefix' => $r['digits_prefix'],
                        'country' => $r['country'] ?: 'International',
                        'iso' => $r['iso'] ?: 'UN',
                        'operator' => $r['operator'] ?: 'Mobile Carrier',
                        'active_dates' => [],
                        'total_otp_hits' => 0,
                        'total_api_hits' => 0,
                        'today_current_hr_otp' => 0,
                        'today_current_hr_api' => 0,
                        'sample_number' => $r['sample_number'],
                        'sample_otp_code' => $r['sample_otp_code'],
                        'last_hit_at' => $r['last_hit_at'],
                        'hours' => $emptyHours,
                    ];
                }

                $g = &$grouped[$pKey];

                $g['active_dates'][$dStr] = true;
                $g['total_otp_hits'] += $r['otp_broadcast_hits'];
                $g['total_api_hits'] += $r['api_hits_delta'];

                if ($dStr === $todayLocal && $hr === $currentHour) {
                    $g['today_current_hr_otp'] += $r['otp_broadcast_hits'];
                    $g['today_current_hr_api'] += $r['api_hits_delta'];
                }

                if ($r['country'] !== 'International' && $r['country'] !== 'Unknown' && ($g['country'] === 'International' || $g['country'] === 'Unknown')) {
                    $g['country'] = $r['country'];
                }
                if ($r['iso'] !== 'UN' && $g['iso'] === 'UN') {
                    $g['iso'] = $r['iso'];
                }
                if ($r['operator'] !== 'Mobile' && $r['operator'] !== 'Mobile Carrier' && ($g['operator'] === 'Mobile' || $g['operator'] === 'Mobile Carrier')) {
                    $g['operator'] = $r['operator'];
                }
                if ($r['sample_number']) {
                    $g['sample_number'] = $r['sample_number'];
                }
                if ($r['sample_otp_code']) {
                    $g['sample_otp_code'] = $r['sample_otp_code'];
                }
                if (strcmp($r['last_hit_at'], $g['last_hit_at']) > 0) {
                    $g['last_hit_at'] = $r['last_hit_at'];
                }

                $g['hours'][$hr]['days'][$dStr] = true;
                if ($r['otp_broadcast_hits'] > 0) {
                    $g['hours'][$hr]['otp_days'][$dStr] = true;
                }
                $g['hours'][$hr]['otp_hits'] += $r['otp_broadcast_hits'];
                $g['hours'][$hr]['api_hits'] += $r['api_hits_delta'];
                $g['hours'][$hr]['slots_sum'] += max(1, $this->countMaskBits($r['slot_5m_mask']));
                $g['hours'][$hr]['rows_cnt']++;
                unset($g);
            }

            $observedDaysCount = max(1, count($observedDatesAll));
            $effectiveWindowDenom = max(1, min($days, $observedDaysCount));

            // Global 24-hour heatmap accumulators (for currently selected service filter)
            $globalHeatmap = [];
            for ($h = 0; $h < 24; $h++) {
                $globalHeatmap[$h] = [
                    'hour' => $h,
                    'label' => str_pad((string) $h, 2, '0', STR_PAD_LEFT) . ':00',
                    'window_label' => sprintf('%02d:00 - %02d:00 %s', $h, ($h + 1) % 24, $tzAbbr),
                    'otp_hits' => 0,
                    'api_hits' => 0,
                    'active_prefixes' => 0,
                    'intensity_pct' => 0,
                    'is_current' => $h === $currentHour,
                    'is_next' => $h === $nextHour,
                ];
            }

            $perfMap = $this->zenex->getInternalPrefixPerformanceMap();
            $patterns = [];
            $hotNowCount = 0;
            $flashBurstCount = 0;
            $likelyNextCount = 0;
            $coolingDownCount = 0;

            foreach ($grouped as $pKey => $g) {
                $prefixActiveDays = max(1, count($g['active_dates']));
                $totalSlotsAcrossActiveHours = 0;
                $activeHourBucketsCnt = 0;

                // Pass 1: compute raw hourly scores & global heatmap totals
                $baseHourProbs = array_fill(0, 24, 0);
                for ($h = 0; $h < 24; $h++) {
                    $hb = $g['hours'][$h];
                    $daysInHour = count($hb['days']);
                    $otpInHour = $hb['otp_hits'];
                    $apiInHour = $hb['api_hits'];

                    if ($daysInHour === 0 && $otpInHour === 0 && $apiInHour === 0) {
                        $baseHourProbs[$h] = 0;
                        continue;
                    }

                    $globalHeatmap[$h]['otp_hits'] += $otpInHour;
                    $globalHeatmap[$h]['api_hits'] += $apiInHour;
                    $globalHeatmap[$h]['active_prefixes']++;

                    $avgSlots = $hb['rows_cnt'] > 0 ? ($hb['slots_sum'] / $hb['rows_cnt']) : 1.0;
                    $totalSlotsAcrossActiveHours += $avgSlots;
                    $activeHourBucketsCnt++;

                    // Multi-factor historical probability for hour h:
                    // 1) Recurrence across observed days (40%)
                    $recurrenceGlobal = min(1.0, $daysInHour / $effectiveWindowDenom);
                    $recurrenceSelf = min(1.0, $daysInHour / $prefixActiveDays);
                    $recurrenceScore = ($recurrenceGlobal * 0.65) + ($recurrenceSelf * 0.35);

                    // 2) Signal volume (OTP weighted 4x over passive range hits) (30%)
                    $weightedSignal = ($otpInHour * 4.0) + ($apiInHour * 0.85);
                    $volumeScore = min(1.0, log(1 + $weightedSignal) / log(1 + 55));

                    // 3) Verified live OTP realization bonus (20%)
                    $otpRealization = $otpInHour > 0
                        ? min(1.0, 0.50 + (($otpInHour / ($otpInHour + 6.0)) * 0.50))
                        : 0.16;

                    // 4) Intra-hour slot continuity (10%)
                    $continuityScore = min(1.0, $avgSlots / 6.0);

                    $rawProb = (
                        ($recurrenceScore * 0.40)
                        + ($volumeScore * 0.30)
                        + ($otpRealization * 0.20)
                        + ($continuityScore * 0.10)
                    ) * 94.0;

                    $baseHourProbs[$h] = (int) max(10, min(95, round($rawProb)));
                }

                // Pass 2: slight neighbor smoothing (+4..8%) for spillover around midnight/hour boundaries
                $hoursOutput = [];
                $peakProb = 0;
                for ($h = 0; $h < 24; $h++) {
                    $prevH = ($h + 23) % 24;
                    $nextH = ($h + 1) % 24;
                    $p = $baseHourProbs[$h];
                    if ($p === 0) {
                        $neighborMax = max($baseHourProbs[$prevH], $baseHourProbs[$nextH]);
                        if ($neighborMax >= 65) {
                            $p = (int) round($neighborMax * 0.14);
                        }
                    }
                    $peakProb = max($peakProb, $p);

                    $hoursOutput[$h] = [
                        'hour' => $h,
                        'label' => str_pad((string) $h, 2, '0', STR_PAD_LEFT) . ':00',
                        'probability' => $p,
                        'otp_hits' => $g['hours'][$h]['otp_hits'],
                        'api_hits' => $g['hours'][$h]['api_hits'],
                        'days_active' => count($g['hours'][$h]['days']),
                    ];
                }

                // Burst duration & pattern classification from average 5-minute slots
                $overallAvgSlots = $activeHourBucketsCnt > 0
                    ? ($totalSlotsAcrossActiveHours / $activeHourBucketsCnt)
                    : 1.0;

                if ($overallAvgSlots <= 2.2) {
                    $patternType = 'flash_burst';
                    $estWindowMin = max(5, (int) round($overallAvgSlots * 5.5));
                } elseif ($overallAvgSlots <= 5.5) {
                    $patternType = 'wave';
                    $estWindowMin = (int) round($overallAvgSlots * 5.0);
                } else {
                    $patternType = 'sustained';
                    $estWindowMin = min(60, (int) round($overallAvgSlots * 5.0));
                }

                // Live recency calculation in minutes relative to nowWib
                $minutesSinceLastHit = null;
                if (!empty($g['last_hit_at']) && strlen($g['last_hit_at']) >= 16) {
                    try {
                        $lastDt = Carbon::parse($g['last_hit_at'], self::TZ);
                        $diffMin = (int) floor($lastDt->diffInSeconds($nowWib, false) / 60);
                        $minutesSinceLastHit = max(0, $diffMin);
                    } catch (\Throwable) {
                        $minutesSinceLastHit = null;
                    }
                }

                $isBurstingNow = $minutesSinceLastHit !== null && $minutesSinceLastHit <= 10;
                $isWarmNow = $minutesSinceLastHit !== null && $minutesSinceLastHit > 10 && $minutesSinceLastHit <= 22;
                $justCooledDown = $minutesSinceLastHit !== null && $minutesSinceLastHit > 12 && $minutesSinceLastHit <= 75;

                // Calibrate live current-hour probability with real-time momentum
                $nowProb = $hoursOutput[$currentHour]['probability'];
                if ($isBurstingNow) {
                    $liveBoost = min(26, ($g['today_current_hr_otp'] * 3) + ($g['today_current_hr_api'] > 0 ? 8 : 4));
                    $nowProb = min(98, max($nowProb, 66) + $liveBoost);
                    $hoursOutput[$currentHour]['probability'] = $nowProb;
                    $peakProb = max($peakProb, $nowProb);
                } elseif ($justCooledDown) {
                    // Crucial: hit earlier, but stopped >12m ago -> drop live probability so user knows burst ended
                    $nowProb = (int) max(12, round($nowProb * 0.46));
                } elseif (
                    $g['today_current_hr_otp'] === 0
                    && $g['today_current_hr_api'] === 0
                    && $currentMinute >= 25
                    && $nowProb > 0
                ) {
                    $nowProb = (int) max(8, round($nowProb * 0.65));
                }

                // Next-hour probability (+1h WIB)
                $nextProb = $hoursOutput[$nextHour]['probability'];
                if ($isBurstingNow && $currentMinute >= 45) {
                    $nextProb = min(95, max($nextProb, (int) round($nowProb * 0.74)));
                }

                // Assign clear momentum status (rendered strictly with vector icons on UI)
                if ($isBurstingNow && $patternType === 'flash_burst') {
                    $momentumStatus = 'flash_burst';
                    $flashBurstCount++;
                    $hotNowCount++;
                } elseif ($nowProb >= 65 && ($isBurstingNow || $isWarmNow || $g['today_current_hr_otp'] > 0)) {
                    $momentumStatus = 'hot_now';
                    $hotNowCount++;
                } elseif ($justCooledDown) {
                    $momentumStatus = 'cooling_down';
                    $coolingDownCount++;
                } elseif ($nextProb >= 50) {
                    $momentumStatus = 'likely_next';
                    $likelyNextCount++;
                } elseif ($nowProb >= 68) {
                    $momentumStatus = 'hot_now';
                    $hotNowCount++;
                } else {
                    $momentumStatus = 'scheduled';
                }

                if ($nextProb >= 50 && $momentumStatus !== 'likely_next') {
                    $likelyNextCount++;
                }

                // Top 3 peak hours WIB for this prefix
                $sortedHours = $hoursOutput;
                usort($sortedHours, static function (array $a, array $b) {
                    if ($b['probability'] !== $a['probability']) {
                        return $b['probability'] <=> $a['probability'];
                    }
                    return $b['otp_hits'] <=> $a['otp_hits'];
                });

                $peakHours = [];
                foreach (array_slice($sortedHours, 0, 3) as $sh) {
                    if ($sh['probability'] < 18) {
                        continue;
                    }
                    $hVal = $sh['hour'];
                    $peakHours[] = [
                        'hour' => $hVal,
                        'label' => sprintf('%02d:00', $hVal),
                        'window' => sprintf('%02d:00-%02d:00', $hVal, ($hVal + 1) % 24),
                        'probability' => $sh['probability'],
                        'otp_hits' => $sh['otp_hits'],
                    ];
                }

                $lastHitStr = (string) ($g['last_hit_at'] ?? '');
                $lastHitTimeWib = strlen($lastHitStr) >= 19 ? UserTimezone::convertWibTime($lastHitStr, $tzName, 'H:i:s') : '--:--:--';
                $perf = $this->zenex->lookupPrefixPerformance($perfMap, (string) $g['prefix_range'], (string) $g['digits_prefix']);

                $patterns[] = [
                    'key' => (string) $pKey,
                    'service' => (string) $g['service'],
                    'prefix_range' => (string) $g['prefix_range'],
                    'digits_prefix' => (string) $g['digits_prefix'],
                    'copy_prefix' => '+' . (string) $g['digits_prefix'],
                    'admin_full_number' => $includeFullNumbers
                        ? $this->resolveRepeatFullNumber((string) $g['digits_prefix'], $g['sample_number'])
                        : null,
                    'country' => (string) $g['country'],
                    'iso' => (string) $g['iso'],
                    'operator' => (string) $g['operator'],
                    'now_probability' => $nowProb,
                    'next_hour_probability' => $nextProb,
                    'peak_probability' => $peakProb,
                    'momentum_status' => $momentumStatus,
                    'pattern_type' => $patternType,
                    'est_window_minutes' => $estWindowMin,
                    'active_days_count' => $prefixActiveDays,
                    'total_otp_hits' => $g['total_otp_hits'],
                    'total_api_hits' => $g['total_api_hits'],
                    'sample_otp_code' => $g['sample_otp_code'],
                    'last_hit_at' => $lastHitStr,
                    'last_hit_time_wib' => $lastHitTimeWib,
                    'minutes_since_last_hit' => $minutesSinceLastHit,
                    'win_rate' => $perf['win_rate'] ?? null,
                    'avg_otp_seconds' => $perf['avg_otp_seconds'] ?? null,
                    'perf_samples' => $perf['samples'] ?? 0,
                    'peak_hours' => $peakHours,
                    'hours' => array_values($hoursOutput),
                ];
            }

            // Normalize global 24h heatmap intensity (0..100%) and locate best global hour
            $maxHeatScore = 1;
            $bestGlobalHour = $currentHour;
            $bestGlobalScore = -1;
            for ($h = 0; $h < 24; $h++) {
                $score = ($globalHeatmap[$h]['otp_hits'] * 3) + $globalHeatmap[$h]['api_hits'];
                if ($score > $maxHeatScore) {
                    $maxHeatScore = $score;
                }
                if ($score > $bestGlobalScore) {
                    $bestGlobalScore = $score;
                    $bestGlobalHour = $h;
                }
            }

            for ($h = 0; $h < 24; $h++) {
                $score = ($globalHeatmap[$h]['otp_hits'] * 3) + $globalHeatmap[$h]['api_hits'];
                $globalHeatmap[$h]['intensity_pct'] = $score > 0
                    ? (int) max(8, min(100, round(($score / $maxHeatScore) * 100)))
                    : 0;
            }

            // Sort patterns by real-time operational usefulness: Now Prob -> Next Hour Prob -> Total OTP Hits
            usort($patterns, static function (array $a, array $b) {
                if ($b['now_probability'] !== $a['now_probability']) {
                    return $b['now_probability'] <=> $a['now_probability'];
                }
                if ($b['next_hour_probability'] !== $a['next_hour_probability']) {
                    return $b['next_hour_probability'] <=> $a['next_hour_probability'];
                }
                return $b['total_otp_hits'] <=> $a['total_otp_hits'];
            });

            // Build sorted available_services filter list (cast service to string because PHP casts numeric array keys like "1688" to int)
            $availableServices = [];
            foreach ($serviceMetaMap as $meta) {
                $availableServices[] = [
                    'service' => (string) $meta['service'],
                    'prefixes_count' => count($meta['prefixes']),
                    'otp_hits' => $meta['otp_hits'],
                    'api_hits' => $meta['api_hits'],
                ];
            }
            usort($availableServices, function (array $a, array $b) {
                $pa = self::PRIORITY_SERVICES[$a['service']] ?? 99;
                $pb = self::PRIORITY_SERVICES[$b['service']] ?? 99;
                if ($pa !== $pb) {
                    return $pa <=> $pb;
                }
                return ($b['otp_hits'] * 3 + $b['api_hits']) <=> ($a['otp_hits'] * 3 + $a['api_hits']);
            });

            $topNow = null;
            if (!empty($patterns)) {
                $first = $patterns[0];
                $topNow = [
                    'service' => $first['service'],
                    'prefix_range' => $first['prefix_range'],
                    'probability' => $first['now_probability'],
                    'country' => $first['country'],
                ];
            }

            $byNext = $patterns;
            usort($byNext, static fn ($a, $b) => $b['next_hour_probability'] <=> $a['next_hour_probability']);
            $topNext = !empty($byNext) ? [
                'service' => $byNext[0]['service'],
                'prefix_range' => $byNext[0]['prefix_range'],
                'probability' => $byNext[0]['next_hour_probability'],
                'country' => $byNext[0]['country'],
            ] : null;

            return [
                'ok' => true,
                'tz_meta' => $tzMeta,
                'now_wib' => $nowLocal->format('H:i:s'),
                'today_wib' => $todayLocal,
                'current_hour_wib' => $currentHour,
                'current_hour_label' => sprintf('%02d:00 - %02d:00 %s', $currentHour, $nextHour, $tzAbbr),
                'next_hour_wib' => $nextHour,
                'next_hour_label' => sprintf('%02d:00 - %02d:00 %s', $nextHour, ($nextHour + 1) % 24, $tzAbbr),
                'window_days' => $days,
                'observed_days' => $observedDaysCount,
                'selected_service' => $svcFilter,
                'available_services' => $availableServices,
                'hourly_heatmap' => array_values($globalHeatmap),
                'summary' => [
                    'total_tracked_prefixes' => count($patterns),
                    'hot_now_count' => $hotNowCount,
                    'flash_burst_count' => $flashBurstCount,
                    'likely_next_hour_count' => $likelyNextCount,
                    'cooling_down_count' => $coolingDownCount,
                    'best_global_hour_wib' => $bestGlobalHour,
                    'best_global_hour_label' => sprintf('%02d:00 - %02d:00 %s', $bestGlobalHour, ($bestGlobalHour + 1) % 24, $tzAbbr),
                    'top_now_prefix' => $topNow,
                    'top_next_prefix' => $topNext,
                ],
                'patterns' => array_slice($patterns, 0, 500),
            ];
        } catch (\Throwable $e) {
            Log::error('V3RNET PrefixTrackerService getTimePatternAnalytics error', [
                'error' => $e->getMessage(),
            ]);
            return $this->emptyAnalytics($nowLocal, $todayLocal, $currentHour, $nextHour, $days, $svcFilter, $tzMeta);
        }
    }

    /**
     * Fallback derivation directly from prefix_tracker_entries when hourly stats table is newly created or pre-migration.
     */
    private function deriveHourlyRowsFromEntries(string $startDate, string $todayWib): array
    {
        $entries = PrefixTrackerEntry::query()
            ->where('tracked_date', '>=', $startDate)
            ->where('tracked_date', '<=', $todayWib)
            ->get();

        $rows = [];
        foreach ($entries as $e) {
            $firstStr = (string) $e->first_detected_at;
            $lastStr = (string) ($e->last_detected_at ?: $firstStr);
            if (strlen($firstStr) < 16) {
                continue;
            }
            $dStr = substr((string) $e->tracked_date, 0, 10);
            $fh = max(0, min(23, (int) substr($firstStr, 11, 2)));
            $fm = max(0, min(59, (int) substr($firstStr, 14, 2)));
            $lh = max(0, min(23, (int) substr($lastStr, 11, 2)));
            $lm = max(0, min(59, (int) substr($lastStr, 14, 2)));

            $fBit = 1 << min(11, intdiv($fm, 5));
            $lBit = 1 << min(11, intdiv($lm, 5));

            if ($fh === $lh) {
                $rows[] = [
                    'tracked_date' => $dStr,
                    'hour_wib' => $fh,
                    'service' => (string) $e->service,
                    'prefix_range' => (string) $e->prefix_range,
                    'digits_prefix' => (string) $e->digits_prefix,
                    'country' => (string) $e->country,
                    'iso' => (string) $e->iso,
                    'operator' => (string) $e->operator,
                    'api_hits_delta' => max(1, (int) $e->api_hits),
                    'otp_broadcast_hits' => (int) $e->broadcast_hits,
                    'slot_5m_mask' => $fBit | $lBit,
                    'sample_number' => $e->sample_number,
                    'sample_otp_code' => $e->sample_otp_code,
                    'last_hit_at' => $lastStr,
                ];
            } else {
                $firstApi = (int) ceil(((int) $e->api_hits) * 0.45);
                $firstOtp = (int) floor(((int) $e->broadcast_hits) * 0.45);
                $rows[] = [
                    'tracked_date' => $dStr,
                    'hour_wib' => $fh,
                    'service' => (string) $e->service,
                    'prefix_range' => (string) $e->prefix_range,
                    'digits_prefix' => (string) $e->digits_prefix,
                    'country' => (string) $e->country,
                    'iso' => (string) $e->iso,
                    'operator' => (string) $e->operator,
                    'api_hits_delta' => max(1, $firstApi),
                    'otp_broadcast_hits' => $firstOtp,
                    'slot_5m_mask' => $fBit,
                    'sample_number' => $e->sample_number,
                    'sample_otp_code' => $e->sample_otp_code,
                    'last_hit_at' => $firstStr,
                ];
                $rows[] = [
                    'tracked_date' => $dStr,
                    'hour_wib' => $lh,
                    'service' => (string) $e->service,
                    'prefix_range' => (string) $e->prefix_range,
                    'digits_prefix' => (string) $e->digits_prefix,
                    'country' => (string) $e->country,
                    'iso' => (string) $e->iso,
                    'operator' => (string) $e->operator,
                    'api_hits_delta' => max(1, ((int) $e->api_hits) - $firstApi),
                    'otp_broadcast_hits' => max(0, ((int) $e->broadcast_hits) - $firstOtp),
                    'slot_5m_mask' => $lBit,
                    'sample_number' => $e->sample_number,
                    'sample_otp_code' => $e->sample_otp_code,
                    'last_hit_at' => $lastStr,
                ];
            }
        }

        return $rows;
    }

    private function emptyAnalytics(
        Carbon $nowLocal,
        string $todayLocal,
        int $currentHour,
        int $nextHour,
        int $days,
        string $svcFilter,
        ?array $tzMeta = null
    ): array {
        $resolvedMeta = $tzMeta ?? UserTimezone::meta(self::TZ);
        $tzAbbr = $resolvedMeta['abbr'];
        $heatmap = [];
        for ($h = 0; $h < 24; $h++) {
            $heatmap[] = [
                'hour' => $h,
                'label' => sprintf('%02d:00', $h),
                'window_label' => sprintf('%02d:00 - %02d:00 %s', $h, ($h + 1) % 24, $tzAbbr),
                'otp_hits' => 0,
                'api_hits' => 0,
                'active_prefixes' => 0,
                'intensity_pct' => 0,
                'is_current' => $h === $currentHour,
                'is_next' => $h === $nextHour,
            ];
        }

        return [
            'ok' => false,
            'tz_meta' => $resolvedMeta,
            'now_wib' => $nowLocal->format('H:i:s'),
            'today_wib' => $todayLocal,
            'current_hour_wib' => $currentHour,
            'current_hour_label' => sprintf('%02d:00 - %02d:00 %s', $currentHour, $nextHour, $tzAbbr),
            'next_hour_wib' => $nextHour,
            'next_hour_label' => sprintf('%02d:00 - %02d:00 %s', $nextHour, ($nextHour + 1) % 24, $tzAbbr),
            'window_days' => $days,
            'observed_days' => 1,
            'selected_service' => $svcFilter,
            'available_services' => [],
            'hourly_heatmap' => $heatmap,
            'summary' => [
                'total_tracked_prefixes' => 0,
                'hot_now_count' => 0,
                'flash_burst_count' => 0,
                'likely_next_hour_count' => 0,
                'cooling_down_count' => 0,
                'best_global_hour_wib' => $currentHour,
                'best_global_hour_label' => sprintf('%02d:00 - %02d:00 %s', $currentHour, $nextHour, $tzAbbr),
                'top_now_prefix' => null,
                'top_next_prefix' => null,
            ],
            'patterns' => [],
        ];
    }

    /**
     * Builds the Admin-only List Success Prefix payload:
     * All user phone numbers that successfully generated/received an OTP, with clean Number + OTP message,
     * extracted code, platform classification, timestamps, hit counts, date filtering, and Country Flag breakdown.
     */
    public function getSuccessPrefixSnapshot(
        string $displayTz = self::TZ,
        bool $syncUpstream = false,
        ?string $requestedDate = null
    ): array {
        $tzMeta = UserTimezone::meta($displayTz);
        $tzName = $tzMeta['tz'];
        $nowLocal = Carbon::now($tzName);
        $todayDate = $nowLocal->format('Y-m-d');
        $yesterdayDate = $nowLocal->copy()->subDay()->format('Y-m-d');

        $normalizedDate = null;
        if (is_string($requestedDate)) {
            $trimmedDate = trim($requestedDate);
            if ($trimmedDate !== '' && strtoupper($trimmedDate) !== 'ALL' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $trimmedDate)) {
                $normalizedDate = $trimmedDate;
            }
        }
        $selectedDate = $normalizedDate ?? 'ALL';

        if ($syncUpstream) {
            try {
                $this->zenex->syncUpstreamOtpsIfDue();
            } catch (\Throwable) {
                // Non-blocking fallback to MySQL records
            }
        }

        if (! Schema::hasTable('user_otps')) {
            return [
                'ok' => true,
                'tz_meta' => $tzMeta,
                'now_wib' => $nowLocal->format('H:i:s'),
                'selected_date' => $selectedDate,
                'today_date' => $todayDate,
                'yesterday_date' => $yesterdayDate,
                'available_dates' => [],
                'total_count' => 0,
                'unique_numbers_count' => 0,
                'unique_countries_count' => 0,
                'countries' => [],
                'platforms' => [],
                'items' => [],
            ];
        }

        try {
            $hasUserNumbers = Schema::hasTable('user_numbers');
            $query = DB::table('user_otps');

            if ($hasUserNumbers) {
                $query->leftJoin('user_numbers', 'user_numbers.id', '=', 'user_otps.user_number_id')
                    ->select([
                        'user_otps.id',
                        'user_otps.number',
                        'user_otps.otp',
                        'user_otps.extracted_code',
                        'user_otps.country as otp_country',
                        'user_otps.otp_created_at',
                        'user_otps.created_at',
                        'user_numbers.full_number as user_full_number',
                        'user_numbers.country as num_country',
                        'user_numbers.iso as num_iso',
                    ]);
            } else {
                $query->select([
                    'user_otps.id',
                    'user_otps.number',
                    'user_otps.otp',
                    'user_otps.extracted_code',
                    'user_otps.country as otp_country',
                    'user_otps.otp_created_at',
                    'user_otps.created_at',
                ]);
            }

            $rows = $query
                ->orderByDesc('user_otps.id')
                ->limit(3000)
                ->get();

            $dateAgg = [];
            $filteredRaw = [];
            $numberHitCount = [];

            foreach ($rows as $row) {
                $rawNum = trim((string) ($row->user_full_number ?? $row->number ?? ''));
                $digits = preg_replace('/\D+/', '', $rawNum ?: (string) ($row->number ?? '')) ?? '';
                if ($digits === '') {
                    continue;
                }

                $otpMsg = trim($this->zenex->maskUpstreamBranding((string) ($row->otp ?? '')));
                if ($otpMsg === '') {
                    continue;
                }

                $dtLocal = null;
                $rawOtpTime = trim((string) ($row->otp_created_at ?? ''));
                if ($rawOtpTime !== '') {
                    try {
                        $dtLocal = Carbon::parse($rawOtpTime, 'UTC')->setTimezone($tzName);
                    } catch (\Throwable) {
                        $dtLocal = null;
                    }
                }
                if (! $dtLocal && ! empty($row->created_at)) {
                    try {
                        $dtLocal = Carbon::parse((string) $row->created_at, 'UTC')->setTimezone($tzName);
                    } catch (\Throwable) {
                        $dtLocal = null;
                    }
                }
                if (! $dtLocal) {
                    $dtLocal = $nowLocal->copy();
                }

                $dateLocal = $dtLocal->format('Y-m-d');
                if (! isset($dateAgg[$dateLocal])) {
                    $dateAgg[$dateLocal] = [
                        'date' => $dateLocal,
                        'count' => 0,
                        'numbers_set' => [],
                    ];
                }
                $dateAgg[$dateLocal]['count']++;
                $dateAgg[$dateLocal]['numbers_set'][$digits] = true;

                if ($normalizedDate !== null && $dateLocal !== $normalizedDate) {
                    continue;
                }

                $numberHitCount[$digits] = ($numberHitCount[$digits] ?? 0) + 1;
                $filteredRaw[] = [
                    'row' => $row,
                    'digits' => $digits,
                    'otpMsg' => $otpMsg,
                    'dtLocal' => $dtLocal,
                    'dateLocal' => $dateLocal,
                ];
            }

            $availableDates = [];
            foreach ($dateAgg as $dRow) {
                $availableDates[] = [
                    'date' => $dRow['date'],
                    'count' => $dRow['count'],
                    'unique_numbers_count' => count($dRow['numbers_set']),
                ];
            }
            usort($availableDates, static fn (array $a, array $b): int => strcmp($b['date'], $a['date']));

            $items = [];
            $seenNumbers = [];
            $countryAgg = [];
            $platformAgg = [];

            foreach ($filteredRaw as $entry) {
                $row = $entry['row'];
                $digits = $entry['digits'];
                $otpMsg = $entry['otpMsg'];
                /** @var Carbon $dtLocal */
                $dtLocal = $entry['dtLocal'];
                $dateLocal = $entry['dateLocal'];

                $hintCountry = trim((string) ($row->otp_country ?? ''));
                if ($hintCountry === '' || strtolower($hintCountry) === 'unknown') {
                    $hintCountry = trim((string) ($row->num_country ?? ''));
                }
                $hintIso = trim((string) ($row->num_iso ?? ''));

                $geo = PhoneCountryResolver::resolve($digits, $hintCountry, $hintIso);
                $countryName = $geo['country'];
                $isoCode = $geo['iso'];
                $dialCode = $geo['code'];

                $platform = $this->classifyService('', $otpMsg);
                $extractedCode = trim((string) ($row->extracted_code ?? ''));
                if ($extractedCode === '') {
                    $extractedCode = (string) ($this->zenex->extractOtpCode($otpMsg) ?? '');
                }

                $displayNumber = '+' . $digits;
                $seenNumbers[$digits] = true;

                $cKey = strtoupper($countryName);
                if (! isset($countryAgg[$cKey])) {
                    $countryAgg[$cKey] = [
                        'country' => $countryName,
                        'iso' => $isoCode,
                        'code' => $dialCode,
                        'count' => 0,
                        'numbers_set' => [],
                    ];
                }
                $countryAgg[$cKey]['count']++;
                $countryAgg[$cKey]['numbers_set'][$digits] = true;
                if ($countryAgg[$cKey]['iso'] === 'UN' && $isoCode !== 'UN') {
                    $countryAgg[$cKey]['iso'] = $isoCode;
                }

                if (! isset($platformAgg[$platform])) {
                    $platformAgg[$platform] = [
                        'platform' => $platform,
                        'count' => 0,
                        'numbers_set' => [],
                    ];
                }
                $platformAgg[$platform]['count']++;
                $platformAgg[$platform]['numbers_set'][$digits] = true;

                $items[] = [
                    'id' => (int) $row->id,
                    'number' => $displayNumber,
                    'digits' => $digits,
                    'otp' => $otpMsg,
                    'extracted_code' => $extractedCode !== '' ? $extractedCode : null,
                    'platform' => $platform,
                    'hit_count' => $numberHitCount[$digits] ?? 1,
                    'country' => $countryName,
                    'iso' => $isoCode,
                    'date_local' => $dateLocal,
                    'time_local' => $dtLocal->format('H:i:s'),
                    'otp_created_at' => $dtLocal->format('Y-m-d H:i:s'),
                    'created_at_iso' => $dtLocal->copy()->utc()->toIso8601String(),
                    'created_ts' => (int) $dtLocal->copy()->utc()->getTimestampMs(),
                ];
            }

            $totalCount = count($items);
            $countries = [];
            foreach ($countryAgg as $cRow) {
                $countries[] = [
                    'country' => $cRow['country'],
                    'iso' => $cRow['iso'],
                    'code' => $cRow['code'],
                    'count' => $cRow['count'],
                    'unique_numbers_count' => count($cRow['numbers_set']),
                    'percent' => $totalCount > 0 ? round(($cRow['count'] / $totalCount) * 100, 1) : 0.0,
                ];
            }

            usort($countries, static function (array $a, array $b): int {
                if ($b['count'] !== $a['count']) {
                    return $b['count'] <=> $a['count'];
                }
                return strcmp($a['country'], $b['country']);
            });

            $platforms = [];
            foreach ($platformAgg as $pRow) {
                $platforms[] = [
                    'platform' => $pRow['platform'],
                    'count' => $pRow['count'],
                    'unique_numbers_count' => count($pRow['numbers_set']),
                    'percent' => $totalCount > 0 ? round(($pRow['count'] / $totalCount) * 100, 1) : 0.0,
                ];
            }

            usort($platforms, static function (array $a, array $b): int {
                if ($b['count'] !== $a['count']) {
                    return $b['count'] <=> $a['count'];
                }
                return strcmp($a['platform'], $b['platform']);
            });

            return [
                'ok' => true,
                'tz_meta' => $tzMeta,
                'now_wib' => $nowLocal->format('H:i:s'),
                'selected_date' => $selectedDate,
                'today_date' => $todayDate,
                'yesterday_date' => $yesterdayDate,
                'available_dates' => $availableDates,
                'total_count' => $totalCount,
                'unique_numbers_count' => count($seenNumbers),
                'unique_countries_count' => count($countries),
                'countries' => $countries,
                'platforms' => $platforms,
                'items' => $items,
            ];
        } catch (\Throwable $e) {
            Log::warning('V3RNET getSuccessPrefixSnapshot warning', ['error' => $e->getMessage()]);
            return [
                'ok' => false,
                'tz_meta' => $tzMeta,
                'now_wib' => $nowLocal->format('H:i:s'),
                'selected_date' => $selectedDate,
                'today_date' => $todayDate,
                'yesterday_date' => $yesterdayDate,
                'available_dates' => [],
                'total_count' => 0,
                'unique_numbers_count' => 0,
                'unique_countries_count' => 0,
                'countries' => [],
                'platforms' => [],
                'items' => [],
            ];
        }
    }
}
