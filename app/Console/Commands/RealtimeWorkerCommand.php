<?php

namespace App\Console\Commands;

use App\Http\Controllers\BroadcastMessageController;
use App\Http\Controllers\ExtractorController;
use App\Http\Controllers\LeaderboardController;
use App\Http\Controllers\UserController;
use App\Models\User;
use App\Services\AccessMonitorService;
use App\Services\PrefixTrackerService;
use App\Services\ZenexApiService;
use App\Support\SiteSettings;
use App\Support\UserTimezone;
use Carbon\Carbon;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class RealtimeWorkerCommand extends Command
{
    protected $signature = 'v3rnet:realtime-worker';

    protected $description = 'Persistent warm JSON-IPC worker driven by Node.js realtime.js';

    private const FRAME_PREFIX = "\x02JSON:";
    private const MAX_OPS_BEFORE_RECYCLE = 2500;

    public function handle(
        AccessMonitorService $accessMonitor,
        PrefixTrackerService $prefixTracker,
        ZenexApiService $zenex,
        ExtractorController $extractor
    ): int {
        // Prevent memory growth from Eloquent query logs in long-running CLI daemon
        DB::disableQueryLog();

        $stdin = fopen('php://stdin', 'r');
        $stdout = fopen('php://stdout', 'w');
        if (! is_resource($stdin) || ! is_resource($stdout)) {
            return self::FAILURE;
        }

        // Emit ready frame
        fwrite($stdout, self::FRAME_PREFIX . json_encode(['ready' => true, 'pid' => getmypid()]) . "\n");
        fflush($stdout);

        $opsCount = 0;

        while (($line = fgets($stdin)) !== false) {
            $trimmed = trim($line);
            if ($trimmed === '') {
                continue;
            }

            $cmd = json_decode($trimmed, true);
            if (! is_array($cmd)) {
                continue;
            }

            $id = $cmd['id'] ?? null;
            $op = (string) ($cmd['op'] ?? '');

            if ($op === 'shutdown') {
                break;
            }

            $opsCount++;
            $response = [
                'id' => $id,
                'ok' => true,
                'recycle' => $opsCount >= self::MAX_OPS_BEFORE_RECYCLE,
            ];

            try {
                if ($op === 'ping') {
                    $response['data'] = ['pong' => true, 'ops' => $opsCount];
                } elseif ($op === 'monitoring') {
                    $specs = is_array($cmd['specs'] ?? null) ? $cmd['specs'] : [];
                    $results = [];
                    foreach ($specs as $spec) {
                        $key = (string) ($spec['key'] ?? 'default');
                        $tz = UserTimezone::normalize((string) ($spec['tz'] ?? UserTimezone::DEFAULT_TZ));
                        $category = (string) ($spec['category'] ?? 'all');
                        $results[$key] = $accessMonitor->buildAdminSnapshot($tz, ['category' => $category]);
                    }
                    $response['data'] = $results;
                } elseif ($op === 'console') {
                    $response['data'] = $zenex->buildConsoleSnapshot(false, false);
                } elseif ($op === 'otps') {
                    $users = is_array($cmd['users'] ?? null) ? $cmd['users'] : [];
                    $results = [];
                    $hasSyncedUpstreamThisBatch = false;

                    foreach ($users as $uSpec) {
                        $key = (string) ($uSpec['key'] ?? '');
                        $uid = (int) ($uSpec['uid'] ?? 0);
                        if ($key === '' || $uid <= 0) {
                            continue;
                        }
                        $date = ! empty($uSpec['date']) ? (string) $uSpec['date'] : null;
                        $tz = ! empty($uSpec['tz']) ? (string) $uSpec['tz'] : null;
                        $isAdmin = (bool) ($uSpec['adm'] ?? false);

                        // Sync upstream OTPs at most ONCE per batch, then read directly from MySQL for all other users!
                        $cacheOnly = $hasSyncedUpstreamThisBatch;
                        $payload = $zenex->getUserQueueAndOtps($uid, $cacheOnly, $date, $tz, $isAdmin);
                        if (! $hasSyncedUpstreamThisBatch && ! empty($payload['archive']['is_today'])) {
                            $hasSyncedUpstreamThisBatch = true;
                        }
                        $results[$key] = $payload;
                    }
                    $response['data'] = $results;
                } elseif ($op === 'prefix_tracker') {
                    $doSync = (bool) ($cmd['sync'] ?? true);
                    if ($doSync) {
                        $prefixTracker->syncIfDue(PrefixTrackerService::DEFAULT_INTERVAL_SECONDS, false, 'realtime-node');
                    }
                    $specs = is_array($cmd['specs'] ?? null) ? $cmd['specs'] : [];
                    $results = [];
                    foreach ($specs as $spec) {
                        $key = (string) ($spec['key'] ?? 'default');
                        $date = ! empty($spec['date']) && $spec['date'] !== 'today' ? (string) $spec['date'] : null;
                        $tz = UserTimezone::normalize((string) ($spec['tz'] ?? UserTimezone::DEFAULT_TZ));
                        $results[$key] = $prefixTracker->getDailySnapshot($date, $tz);
                    }
                    $response['data'] = $results;
                } elseif ($op === 'prefix_analytics') {
                    $doSync = (bool) ($cmd['sync'] ?? true);
                    if ($doSync) {
                        $prefixTracker->syncIfDue(PrefixTrackerService::DEFAULT_INTERVAL_SECONDS, false, 'realtime-node');
                    }
                    $specs = is_array($cmd['specs'] ?? null) ? $cmd['specs'] : [];
                    $results = [];
                    foreach ($specs as $spec) {
                        $key = (string) ($spec['key'] ?? 'default');
                        $days = (int) ($spec['days'] ?? 7);
                        $service = (string) ($spec['service'] ?? 'ALL');
                        $tz = UserTimezone::normalize((string) ($spec['tz'] ?? UserTimezone::DEFAULT_TZ));
                        $results[$key] = $prefixTracker->getTimePatternAnalytics($days, $service, true, $tz);
                    }
                    $response['data'] = $results;
                } elseif ($op === 'prefix_success') {
                    $doSync = (bool) ($cmd['sync'] ?? false);
                    $specs = is_array($cmd['specs'] ?? null) ? $cmd['specs'] : [];
                    $results = [];
                    $didSync = false;
                    foreach ($specs as $spec) {
                        $key = (string) ($spec['key'] ?? 'default');
                        $tz = UserTimezone::normalize((string) ($spec['tz'] ?? UserTimezone::DEFAULT_TZ));
                        $rawDate = isset($spec['date']) ? trim((string) $spec['date']) : '';
                        $date = ($rawDate !== '' && strtoupper($rawDate) !== 'ALL' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawDate))
                            ? $rawDate
                            : null;
                        $results[$key] = $prefixTracker->getSuccessPrefixSnapshot($tz, $doSync && ! $didSync, $date);
                        $didSync = true;
                    }
                    $response['data'] = $results;
                } elseif ($op === 'archive_lookups') {
                    $response['data'] = $extractor->getArchiveLookupMaps();
                } elseif ($op === 'nav_global') {
                    $scopes = is_array($cmd['scopes'] ?? null) ? $cmd['scopes'] : ['base'];
                    $scopeMap = array_flip($scopes);
                    $tzList = is_array($cmd['tzs'] ?? null) && ! empty($cmd['tzs'])
                        ? array_values(array_unique(array_map(static fn ($z) => UserTimezone::normalize((string) $z), $cmd['tzs'])))
                        : [UserTimezone::DEFAULT_TZ];
                    $includeVvip = ! empty($cmd['include_vvip']);
                    $includeAdmin = ! empty($cmd['include_admin']);
                    $adminUid = (int) ($cmd['admin_uid'] ?? 0);

                    $out = [];
                    if (isset($scopeMap['all']) || isset($scopeMap['base'])) {
                        $out['console'] = $zenex->buildConsoleSnapshot(false, true);
                        $out['ranges'] = $zenex->buildMasterRangeDirectory(false, true);
                        $out['leaderboard'] = LeaderboardController::buildAllRankedRows('all');
                        $out['site_links'] = SiteSettings::all();
                    } elseif (isset($scopeMap['site_links'])) {
                        $out['site_links'] = SiteSettings::all();
                    }

                    if (($includeVvip || $includeAdmin) && (isset($scopeMap['all']) || isset($scopeMap['tracker']))) {
                        $trackerByTz = [];
                        foreach ($tzList as $tz) {
                            $trackerByTz[$tz] = $prefixTracker->getDailySnapshot(null, $tz);
                        }
                        $out['tracker_by_tz'] = $trackerByTz;
                    }

                    if ($includeAdmin) {
                        if (isset($scopeMap['all']) || isset($scopeMap['tracker'])) {
                            $analyticsByTz = [];
                            $successByTz = [];
                            foreach ($tzList as $tz) {
                                $analyticsByTz[$tz] = $prefixTracker->getTimePatternAnalytics(7, 'ALL', true, $tz);
                                $successByTz[$tz] = $prefixTracker->getSuccessPrefixSnapshot($tz, false);
                            }
                            $out['analytics_by_tz'] = $analyticsByTz;
                            $out['success_by_tz'] = $successByTz;
                        }
                        if (isset($scopeMap['all']) || isset($scopeMap['monitoring'])) {
                            $monByTz = [];
                            foreach ($tzList as $tz) {
                                $monByTz[$tz] = $accessMonitor->buildAdminSnapshot($tz, ['category' => 'all']);
                            }
                            $out['monitoring_by_tz'] = $monByTz;
                        }
                        if (isset($scopeMap['all']) || isset($scopeMap['archives'])) {
                            $archByTz = [];
                            foreach ($tzList as $tz) {
                                $archByTz[$tz] = [
                                    'files' => $extractor->listAllArchiveFilesMeta($tz),
                                    'tz_meta' => UserTimezone::meta($tz),
                                    'today_local' => Carbon::now($tz)->format('Y-m-d'),
                                ];
                            }
                            $out['archives_by_tz'] = $archByTz;
                        }
                        if (isset($scopeMap['all']) || isset($scopeMap['users'])) {
                            $out['users_admin'] = UserController::buildAdminUsersPayload($adminUid);
                        }
                        if (isset($scopeMap['all']) || isset($scopeMap['announcements'])) {
                            $out['announcements_admin'] = BroadcastMessageController::buildAdminAnnouncementsPayload();
                        }
                    }

                    $response['data'] = $out;
                } elseif ($op === 'nav_user') {
                    $users = is_array($cmd['users'] ?? null) ? $cmd['users'] : [];
                    $uids = array_values(array_unique(array_filter(array_map(static fn ($x) => (int) ($x['uid'] ?? 0), $users))));
                    $userModels = ! empty($uids)
                        ? User::whereIn('id', $uids)->get()->keyBy('id')
                        : collect();

                    $results = [];
                    foreach ($users as $uSpec) {
                        $key = (string) ($uSpec['key'] ?? '');
                        $uid = (int) ($uSpec['uid'] ?? 0);
                        if ($key === '' || $uid <= 0) {
                            continue;
                        }
                        $tz = UserTimezone::normalize((string) ($uSpec['tz'] ?? UserTimezone::DEFAULT_TZ));
                        $isAdmin = (bool) ($uSpec['adm'] ?? false);
                        /** @var User|null $uModel */
                        $uModel = $userModels->get($uid);

                        $results[$key] = [
                            'otps' => $zenex->getUserQueueAndOtps($uid, true, null, $tz, $isAdmin),
                            'notifications' => BroadcastMessageController::buildPayloadForUser($uModel),
                            'account' => $uModel ? [
                                'is_banned' => (bool) $uModel->is_banned,
                                'ban_reason' => $uModel->ban_reason,
                                'role' => $uModel->is_admin ? 'admin' : ($uModel->role ?: 'user'),
                                'is_admin' => (bool) $uModel->is_admin,
                                'name' => (string) $uModel->name,
                            ] : null,
                        ];
                    }
                    $response['data'] = $results;
                } else {
                    $response['ok'] = false;
                    $response['error'] = "Unknown op: {$op}";
                }
            } catch (\Throwable $e) {
                // Reconnect DB on transient MySQL disconnect
                try {
                    DB::reconnect();
                } catch (\Throwable) {
                }
                $response['ok'] = false;
                $response['error'] = $e->getMessage();
            }

            // Capture & discard any accidental output buffer so STDOUT stays strictly framed.
            // Escape Unicode separators (\u2028/\u2029) and write full payload reliably across pipe buffers.
            $encoded = json_encode($response, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
            if ($encoded === false) {
                $encoded = json_encode([
                    'id' => $response['id'] ?? 0,
                    'ok' => false,
                    'error' => 'JSON encode failed: ' . json_last_error_msg(),
                    'data' => null,
                    'recycle' => true,
                ], JSON_UNESCAPED_SLASHES) ?: '{"id":0,"ok":false,"error":"JSON encode error","data":null}';
            }

            $frame = self::FRAME_PREFIX . $encoded . "\n";
            $totalLen = strlen($frame);
            $written = 0;
            while ($written < $totalLen) {
                $n = @fwrite($stdout, $written === 0 ? $frame : substr($frame, $written));
                if ($n === false || $n === 0) {
                    break;
                }
                $written += $n;
            }
            @fflush($stdout);
        }

        return self::SUCCESS;
    }
}
