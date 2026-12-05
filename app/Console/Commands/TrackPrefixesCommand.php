<?php

namespace App\Console\Commands;

use App\Services\PrefixTrackerService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class TrackPrefixesCommand extends Command
{
    protected $signature = 'v3rnet:track-prefixes
                            {--once : Run a single sync cycle and exit (used by scheduler)}
                            {--daemon : Run continuously in standby mode (default when --once is not set)}
                            {--interval=30 : Polling interval in seconds for standby mode}';

    protected $description = 'Standby 30-second V3RNET Prefix & Number Tracker engine (stores daily WIB recap & full/extra numbers in MySQL)';

    public function handle(PrefixTrackerService $tracker): int
    {
        $once = (bool) $this->option('once');
        $interval = max(5, (int) $this->option('interval') ?: PrefixTrackerService::DEFAULT_INTERVAL_SECONDS);

        if ($once) {
            $res = $tracker->syncIfDue(intervalSeconds: 0, force: false, trigger: 'cli-once');
            if ($res['synced'] ?? false) {
                $this->info(sprintf(
                    '[%s WIB] Cycle #%d | Active: %d | Broadcast: %d | +Prefix: %d | +Nomor: %d | %dms',
                    $res['synced_at_wib'],
                    $res['cycle_count'],
                    $res['active_ranges_count'],
                    $res['broadcast_events_count'],
                    $res['new_prefixes'],
                    $res['new_numbers'],
                    $res['duration_ms']
                ));
            } else {
                $this->line('Sync skipped: ' . ($res['skipped_reason'] ?? 'locked'));
            }
            return self::SUCCESS;
        }

        $this->info("==================================================================");
        $this->info("  V3RNET PREFIX & NUMBER TRACKER — STANDBY {$interval}s (MySQL WIB)");
        $this->info("  Press Ctrl+C to stop");
        $this->info("==================================================================");

        $running = true;
        if (function_exists('pcntl_async_signals') && function_exists('pcntl_signal')) {
            pcntl_async_signals(true);
            pcntl_signal(SIGINT, function () use (&$running) {
                $running = false;
            });
            pcntl_signal(SIGTERM, function () use (&$running) {
                $running = false;
            });
        }

        while ($running) {
            $loopStart = microtime(true);
            try {
                DB::connection()->reconnectIfMissingConnection();
                $res = $tracker->syncCycle('daemon');
                $this->line(sprintf(
                    '[%s WIB] Cycle #%d | Ranges: %s (%d) | Feed: %s (%d) | +Prefix Baru: %d | +Nomor Baru: %d | %dms',
                    $res['synced_at_wib'],
                    $res['cycle_count'],
                    $res['ranges_ok'] ? 'OK' : 'ERR',
                    $res['active_ranges_count'],
                    $res['broadcast_ok'] ? 'OK' : 'ERR',
                    $res['broadcast_events_count'],
                    $res['new_prefixes'],
                    $res['new_numbers'],
                    $res['duration_ms']
                ));
            } catch (\Throwable $e) {
                $this->error('Tracker cycle error: ' . $e->getMessage());
            }

            if (!$running) {
                break;
            }

            $elapsed = microtime(true) - $loopStart;
            $sleepSec = max(1, (int) round($interval - $elapsed));
            for ($i = 0; $i < $sleepSec && $running; $i++) {
                sleep(1);
            }
        }

        $this->info('Prefix Tracker standby stopped cleanly.');
        return self::SUCCESS;
    }
}
