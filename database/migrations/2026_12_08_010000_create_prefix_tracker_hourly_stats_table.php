<?php

use Carbon\Carbon;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('prefix_tracker_hourly_stats')) {
            Schema::create('prefix_tracker_hourly_stats', function (Blueprint $table) {
                $table->id();
                $table->date('tracked_date')->index();
                $table->unsignedTinyInteger('hour_wib');
                $table->string('service', 50)->index();
                $table->string('prefix_range', 48);
                $table->string('digits_prefix', 24)->index();
                $table->string('country', 100)->default('International');
                $table->string('iso', 8)->default('UN');
                $table->string('operator', 100)->default('Mobile Carrier');
                $table->unsignedInteger('api_hits_delta')->default(0);
                $table->unsignedInteger('otp_broadcast_hits')->default(0);
                $table->unsignedInteger('unique_numbers_count')->default(0);
                $table->unsignedSmallInteger('slot_5m_mask')->default(0);
                $table->string('sample_number', 48)->nullable();
                $table->string('sample_otp_code', 24)->nullable();
                $table->dateTime('first_hit_at');
                $table->dateTime('last_hit_at');
                $table->timestamps();

                $table->unique(
                    ['tracked_date', 'hour_wib', 'service', 'prefix_range'],
                    'uniq_pth_date_hr_svc_range'
                );
                $table->index(['tracked_date', 'hour_wib'], 'idx_pth_date_hr');
                $table->index(['service', 'prefix_range', 'hour_wib'], 'idx_pth_svc_range_hr');
            });
        }

        $this->backfillExistingData();
    }

    public function down(): void
    {
        Schema::dropIfExists('prefix_tracker_hourly_stats');
    }

    private function backfillExistingData(): void
    {
        if (!Schema::hasTable('prefix_tracker_entries')) {
            return;
        }

        if (DB::table('prefix_tracker_hourly_stats')->exists()) {
            return;
        }

        $nowTs = Carbon::now('Asia/Jakarta')->format('Y-m-d H:i:s');

        DB::table('prefix_tracker_entries')
            ->orderBy('id')
            ->chunkById(400, function ($rows) use ($nowTs) {
                $buckets = [];

                foreach ($rows as $row) {
                    $firstStr = (string) ($row->first_detected_at ?? '');
                    $lastStr = (string) ($row->last_detected_at ?? $firstStr);
                    if (strlen($firstStr) < 16) {
                        continue;
                    }
                    if (strlen($lastStr) < 16) {
                        $lastStr = $firstStr;
                    }

                    $firstHour = max(0, min(23, (int) substr($firstStr, 11, 2)));
                    $firstMin = max(0, min(59, (int) substr($firstStr, 14, 2)));
                    $lastHour = max(0, min(23, (int) substr($lastStr, 11, 2)));
                    $lastMin = max(0, min(59, (int) substr($lastStr, 14, 2)));

                    $firstBit = 1 << min(11, intdiv($firstMin, 5));
                    $lastBit = 1 << min(11, intdiv($lastMin, 5));

                    $apiHits = max(0, (int) ($row->api_hits ?? 0));
                    $bcastHits = max(0, (int) ($row->broadcast_hits ?? 0));
                    $numsCnt = max(0, (int) ($row->captured_numbers_count ?? 0));
                    $dateStr = substr((string) $row->tracked_date, 0, 10);

                    if ($firstHour === $lastHour) {
                        $mask = $firstBit | $lastBit;
                        if ($lastMin > $firstMin) {
                            for ($m = intdiv($firstMin, 5); $m <= min(11, intdiv($lastMin, 5)); $m++) {
                                $mask |= (1 << $m);
                            }
                        }

                        $key = "{$dateStr}|{$firstHour}|{$row->service}|{$row->prefix_range}";
                        $buckets[$key] = [
                            'tracked_date' => $dateStr,
                            'hour_wib' => $firstHour,
                            'service' => (string) $row->service,
                            'prefix_range' => (string) $row->prefix_range,
                            'digits_prefix' => (string) $row->digits_prefix,
                            'country' => (string) ($row->country ?: 'International'),
                            'iso' => (string) ($row->iso ?: 'UN'),
                            'operator' => (string) ($row->operator ?: 'Mobile Carrier'),
                            'api_hits_delta' => max(1, $apiHits),
                            'otp_broadcast_hits' => $bcastHits,
                            'unique_numbers_count' => $numsCnt,
                            'slot_5m_mask' => $mask,
                            'sample_number' => $row->sample_number,
                            'sample_otp_code' => $row->sample_otp_code,
                            'first_hit_at' => $firstStr,
                            'last_hit_at' => $lastStr,
                            'created_at' => $nowTs,
                            'updated_at' => $nowTs,
                        ];
                    } else {
                        // Split solely between firstHour and lastHour so silent mid-day gaps are preserved
                        $firstApi = (int) ceil($apiHits * 0.45);
                        $lastApi = max(1, $apiHits - $firstApi);
                        $firstOtp = (int) floor($bcastHits * 0.45);
                        $lastOtp = max(0, $bcastHits - $firstOtp);

                        $k1 = "{$dateStr}|{$firstHour}|{$row->service}|{$row->prefix_range}";
                        $buckets[$k1] = [
                            'tracked_date' => $dateStr,
                            'hour_wib' => $firstHour,
                            'service' => (string) $row->service,
                            'prefix_range' => (string) $row->prefix_range,
                            'digits_prefix' => (string) $row->digits_prefix,
                            'country' => (string) ($row->country ?: 'International'),
                            'iso' => (string) ($row->iso ?: 'UN'),
                            'operator' => (string) ($row->operator ?: 'Mobile Carrier'),
                            'api_hits_delta' => max(1, $firstApi),
                            'otp_broadcast_hits' => $firstOtp,
                            'unique_numbers_count' => (int) floor($numsCnt * 0.5),
                            'slot_5m_mask' => $firstBit,
                            'sample_number' => $row->sample_number,
                            'sample_otp_code' => $row->sample_otp_code,
                            'first_hit_at' => $firstStr,
                            'last_hit_at' => $firstStr,
                            'created_at' => $nowTs,
                            'updated_at' => $nowTs,
                        ];

                        $k2 = "{$dateStr}|{$lastHour}|{$row->service}|{$row->prefix_range}";
                        $buckets[$k2] = [
                            'tracked_date' => $dateStr,
                            'hour_wib' => $lastHour,
                            'service' => (string) $row->service,
                            'prefix_range' => (string) $row->prefix_range,
                            'digits_prefix' => (string) $row->digits_prefix,
                            'country' => (string) ($row->country ?: 'International'),
                            'iso' => (string) ($row->iso ?: 'UN'),
                            'operator' => (string) ($row->operator ?: 'Mobile Carrier'),
                            'api_hits_delta' => $lastApi,
                            'otp_broadcast_hits' => $lastOtp,
                            'unique_numbers_count' => max(0, $numsCnt - (int) floor($numsCnt * 0.5)),
                            'slot_5m_mask' => $lastBit,
                            'sample_number' => $row->sample_number,
                            'sample_otp_code' => $row->sample_otp_code,
                            'first_hit_at' => $lastStr,
                            'last_hit_at' => $lastStr,
                            'created_at' => $nowTs,
                            'updated_at' => $nowTs,
                        ];
                    }
                }

                if (!empty($buckets)) {
                    foreach (array_chunk(array_values($buckets), 150) as $batch) {
                        DB::table('prefix_tracker_hourly_stats')->insertOrIgnore($batch);
                    }
                }
            });
    }
};
