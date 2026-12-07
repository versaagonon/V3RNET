<?php

namespace Tests\Feature;

use App\Models\PrefixTrackerHourlyStat;
use App\Models\User;
use App\Services\PrefixTrackerService;
use App\Services\ZenexApiService;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class PrefixTimePatternTest extends TestCase
{
    use RefreshDatabase;

    public function test_prefix_analytics_is_restricted_to_admin_and_vvip_only(): void
    {
        $regularUser = User::factory()->create([
            'is_admin' => false,
            'role' => 'user',
        ]);

        $this->actingAs($regularUser)
            ->get('/prefix-analytics')
            ->assertNotFound();

        $this->actingAs($regularUser)
            ->getJson('/v3rnet/api/prefix-analytics')
            ->assertNotFound();

        $vvipUser = User::factory()->create([
            'is_admin' => false,
            'role' => 'vvip',
        ]);

        $this->actingAs($vvipUser)
            ->get('/prefix-analytics')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->component('PrefixTracker/Analytics'));
    }

    public function test_probability_engine_detects_active_bursts_cooling_down_and_hides_full_numbers_from_non_admin(): void
    {
        $nowWib = Carbon::now(PrefixTrackerService::TZ);
        $today = $nowWib->format('Y-m-d');
        $yesterday = $nowWib->copy()->subDay()->format('Y-m-d');
        $currHour = (int) $nowWib->format('G');
        $nextHour = ($currHour + 1) % 24;

        // 1) Active Flash Burst right now (2 mins ago)
        $twoMinAgo = $nowWib->copy()->subMinutes(2)->format('Y-m-d H:i:s');
        PrefixTrackerHourlyStat::create([
            'tracked_date' => $today,
            'hour_wib' => $currHour,
            'service' => 'TELEGRAM',
            'prefix_range' => '263777XXX',
            'digits_prefix' => '263777',
            'country' => 'Zimbabwe',
            'iso' => 'ZW',
            'operator' => 'Econet',
            'api_hits_delta' => 12,
            'otp_broadcast_hits' => 21,
            'unique_numbers_count' => 3,
            'slot_5m_mask' => 0b000000000011, // 2 x 5-min slots (~10m brief burst)
            'sample_number' => null,
            'sample_otp_code' => '30937',
            'first_hit_at' => $twoMinAgo,
            'last_hit_at' => $twoMinAgo,
        ]);

        // 2) Prefix that hit 30 minutes ago and went silent (>12m idle -> cooling_down)
        $thirtyMinAgo = $nowWib->copy()->subMinutes(30);
        PrefixTrackerHourlyStat::create([
            'tracked_date' => $thirtyMinAgo->format('Y-m-d'),
            'hour_wib' => (int) $thirtyMinAgo->format('G'),
            'service' => 'TELEGRAM',
            'prefix_range' => '225070XXX',
            'digits_prefix' => '225070',
            'country' => 'Ivory Coast',
            'iso' => 'CI',
            'operator' => 'Orange',
            'api_hits_delta' => 8,
            'otp_broadcast_hits' => 9,
            'unique_numbers_count' => 2,
            'slot_5m_mask' => 0b000000000100,
            'sample_number' => '22507000000',
            'sample_otp_code' => '60050',
            'first_hit_at' => $thirtyMinAgo->format('Y-m-d H:i:s'),
            'last_hit_at' => $thirtyMinAgo->format('Y-m-d H:i:s'),
        ]);

        // 3) Prefix historically strong at nextHour
        PrefixTrackerHourlyStat::create([
            'tracked_date' => $yesterday,
            'hour_wib' => $nextHour,
            'service' => 'WHATSAPP',
            'prefix_range' => '968996XXX',
            'digits_prefix' => '968996',
            'country' => 'Oman',
            'iso' => 'OM',
            'operator' => 'Omantel',
            'api_hits_delta' => 25,
            'otp_broadcast_hits' => 18,
            'unique_numbers_count' => 6,
            'slot_5m_mask' => 0b000011111111,
            'sample_number' => null,
            'sample_otp_code' => '881210',
            'first_hit_at' => "{$yesterday} " . sprintf('%02d:05:00', $nextHour),
            'last_hit_at' => "{$yesterday} " . sprintf('%02d:45:00', $nextHour),
        ]);

        // Prevent live external HTTP sync during API test
        $this->mock(ZenexApiService::class, function ($mock) {
            $mock->shouldReceive('pullFreshUpstreamForTracker')->andReturn([
                'ranges_ok' => false,
                'broadcast_ok' => false,
                'ranges' => [],
                'events' => [],
                'message' => 'Mocked',
            ]);
        });

        $vvip = User::factory()->create(['is_admin' => false, 'role' => 'vvip']);
        $admin = User::factory()->create(['is_admin' => true, 'role' => 'admin']);

        // VVIP must NOT see admin_full_number
        $vvipResp = $this->actingAs($vvip)
            ->getJson('/v3rnet/api/prefix-analytics?days=7&service=ALL')
            ->assertOk()
            ->json();

        $this->assertTrue($vvipResp['ok']);
        $this->assertCount(3, $vvipResp['patterns']);
        foreach ($vvipResp['patterns'] as $row) {
            $this->assertNull($row['admin_full_number']);
        }

        $byRange = collect($vvipResp['patterns'])->keyBy('prefix_range');
        $this->assertGreaterThanOrEqual(70, $byRange['263777XXX']['now_probability']);
        $this->assertContains($byRange['263777XXX']['momentum_status'], ['flash_burst', 'hot_now']);
        $this->assertSame('cooling_down', $byRange['225070XXX']['momentum_status']);
        $this->assertGreaterThanOrEqual(50, $byRange['968996XXX']['next_hour_probability']);

        // Admin MUST receive admin_full_number
        $adminResp = $this->actingAs($admin)
            ->getJson('/v3rnet/api/prefix-analytics?days=7&service=TELEGRAM')
            ->assertOk()
            ->json();

        $adminByRange = collect($adminResp['patterns'])->keyBy('prefix_range');
        $this->assertSame('26377777777', $adminByRange['263777XXX']['admin_full_number']);
        $this->assertSame('22507000000', $adminByRange['225070XXX']['admin_full_number']);
    }

    public function test_sync_cycle_populates_hourly_stats_buckets_and_bitmask(): void
    {
        $nowMs = Carbon::now(PrefixTrackerService::TZ)->getTimestampMs();

        $this->mock(ZenexApiService::class, function ($mock) use ($nowMs) {
            $mock->shouldReceive('pullFreshUpstreamForTracker')->once()->andReturn([
                'ranges_ok' => true,
                'broadcast_ok' => true,
                'ranges' => [
                    [
                        'raw_range' => '263777XXX',
                        'service' => 'TELEGRAM',
                        'hits' => 5,
                        'country' => 'Zimbabwe',
                        'iso' => 'ZW',
                        'operator' => 'Econet',
                        'tag' => 'General',
                    ],
                ],
                'events' => [
                    [
                        'id' => 'ev-test-001',
                        'raw_number' => '+26377777777',
                        'raw_service' => 'Telegram',
                        'otp' => 'Telegram code: 49201',
                        'extracted_code' => '49201',
                        'country' => 'Zimbabwe',
                        'iso' => 'ZW',
                        'operator' => 'Econet',
                        'time_ms' => $nowMs,
                    ],
                ],
                'message' => 'OK',
            ]);
            $mock->shouldReceive('maskUpstreamBranding')->andReturnUsing(fn ($s) => $s);
            $mock->shouldReceive('extractOtpCode')->andReturn('49201');
        });

        /** @var PrefixTrackerService $service */
        $service = app(PrefixTrackerService::class);
        $res = $service->syncCycle('phpunit');

        $this->assertTrue($res['synced']);

        $stat = PrefixTrackerHourlyStat::where('service', 'TELEGRAM')
            ->where('prefix_range', '263777XXX')
            ->first();

        $this->assertNotNull($stat);
        $this->assertSame(5, $stat->api_hits_delta);
        $this->assertSame(1, $stat->otp_broadcast_hits);
        $this->assertGreaterThan(0, $stat->slot_5m_mask);
        $this->assertSame('49201', $stat->sample_otp_code);
    }
}
