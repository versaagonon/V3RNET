<?php

namespace App\Console\Commands;

use App\Services\AccessMonitorService;
use App\Services\PrefixTrackerService;
use App\Services\ZenexApiService;
use App\Support\UserTimezone;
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
        ZenexApiService $zenex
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

            // Capture & discard any accidental output buffer so STDOUT stays strictly framed
            fwrite($stdout, self::FRAME_PREFIX . json_encode($response, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n");
            fflush($stdout);
        }

        return self::SUCCESS;
    }
}
