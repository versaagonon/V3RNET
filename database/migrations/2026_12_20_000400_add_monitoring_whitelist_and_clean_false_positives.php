<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('users')) {
            Schema::table('users', function (Blueprint $table) {
                if (! Schema::hasColumn('users', 'is_monitoring_whitelisted')) {
                    $table->boolean('is_monitoring_whitelisted')->default(false)->after('is_banned');
                }
                if (! Schema::hasColumn('users', 'monitoring_whitelist_note')) {
                    $table->string('monitoring_whitelist_note', 190)->nullable()->after('is_monitoring_whitelisted');
                }
                if (! Schema::hasColumn('users', 'monitoring_whitelisted_at')) {
                    $table->timestamp('monitoring_whitelisted_at')->nullable()->after('monitoring_whitelist_note');
                }
            });

            // Auto-whitelist existing Admin accounts by default (still inspectable & toggleable in Whitelist tab)
            DB::table('users')
                ->where('is_admin', true)
                ->where('is_monitoring_whitelisted', false)
                ->update([
                    'is_monitoring_whitelisted' => true,
                    'monitoring_whitelist_note' => 'Admin Utama',
                    'monitoring_whitelisted_at' => now(),
                ]);
        }

        // Clean historical Dual-Stack IPv4/IPv6 & Multi-Pool CGNAT false-positive alerts where client_label matched 100%
        if (Schema::hasTable('user_access_logs')) {
            $candidates = DB::table('user_access_logs')
                ->whereIn('event_type', ['cloned_cookie_sharing', 'concurrent_sharing'])
                ->select(['id', 'event_type', 'ip_address', 'client_label', 'meta'])
                ->get();

            $idsToDelete = [];
            foreach ($candidates as $row) {
                $meta = is_string($row->meta) ? (json_decode($row->meta, true) ?: []) : [];
                $peerClient = trim((string) ($meta['peer_client'] ?? ''));
                $peerIp = trim((string) ($meta['peer_ip'] ?? ''));
                $curClient = trim((string) ($row->client_label ?? ''));
                $curIp = trim((string) ($row->ip_address ?? ''));

                // Same exact browser + OS + device model on same cookie = Dual-Stack IPv4/IPv6 or ISP CGNAT pool
                if ($row->event_type === 'cloned_cookie_sharing' && $peerClient !== '' && $peerClient === $curClient) {
                    $idsToDelete[] = (int) $row->id;
                } elseif ($row->event_type === 'concurrent_sharing' && $peerIp !== '' && $peerIp === $curIp) {
                    // Android UA-reduction (Android 10; K vs Android 14) on exact same IP
                    $idsToDelete[] = (int) $row->id;
                }
            }

            foreach (array_chunk($idsToDelete, 300) as $chunk) {
                DB::table('user_access_logs')->whereIn('id', $chunk)->delete();
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('users')) {
            Schema::table('users', function (Blueprint $table) {
                foreach (['is_monitoring_whitelisted', 'monitoring_whitelist_note', 'monitoring_whitelisted_at'] as $col) {
                    if (Schema::hasColumn('users', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
