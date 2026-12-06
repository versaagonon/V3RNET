<?php

namespace Tests\Feature;

use App\Models\PrefixTrackerEntry;
use App\Models\PrefixTrackerNumber;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class PrefixTrackerTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Config::set('services.zenex.api_key', 'TEST_MAPI_KEY');
        Config::set('services.zenex.core_url', 'https://core.example.test');
        Config::set('services.zenex.web_url', 'https://web.example.test');
    }

    public function test_sync_tracks_daily_prefixes_classifies_services_and_captures_numbers_longer_than_prefix(): void
    {
        $nowMs = Carbon::now('Asia/Jakarta')->getTimestampMs();

        Http::fake([
            'core.example.test/v1/active-ranges' => Http::response([
                'success' => true,
                'message' => 'Active ranges from zenexnetwork',
                'data' => [
                    'active_ranges' => [
                        [
                            'range' => '374954XXX',
                            'service' => 'Telegram',
                            'tag' => 'Premium',
                            'hits' => 42,
                        ],
                        [
                            'range' => '22507478XXX',
                            'service' => 'WhatsApp',
                            'tag' => 'Fast',
                            'hits' => 15,
                        ],
                    ],
                ],
            ], 200),
            'web.example.test/api/v1/global-broadcast' => Http::response([
                'success' => true,
                'message' => 'Broadcast by zenex',
                'data' => [
                    [
                        'id' => 'ZX_TEST_EVENT_1',
                        'number' => '37495469199',
                        'service' => '****',
                        'country' => 'Armenia',
                        'operator' => 'Orange',
                        'otp' => 'Telegram code: 58192 You can also tap https://t.me/login/58192 via zenexnetwork.com',
                        'time' => $nowMs,
                    ],
                    [
                        'id' => 'ZX_TEST_EVENT_2',
                        'number' => '+22507491***',
                        'service' => 'Instagram',
                        'country' => 'Ivory Coast',
                        'operator' => 'Moov',
                        'otp' => '881920 is your Instagram code',
                        'time' => $nowMs,
                    ],
                    [
                        'id' => 'ZX_TEST_EVENT_3',
                        'number' => '998901XXX',
                        'service' => 'TikTok',
                        'country' => 'Uzbekistan',
                        'operator' => 'Beeline',
                        'otp' => '[TikTok] 441290 is your verification code',
                        'time' => $nowMs,
                    ],
                ],
            ], 200),
        ]);

        $this->artisan('v3rnet:track-prefixes --once')->assertExitCode(0);

        $todayWib = Carbon::now('Asia/Jakarta')->format('Y-m-d');

        // 1. Masked service "****" with Telegram OTP text is classified as TELEGRAM and merged into 374954XXX
        $tgEntry = PrefixTrackerEntry::where('tracked_date', $todayWib)
            ->where('service', 'TELEGRAM')
            ->where('prefix_range', '374954XXX')
            ->first();

        $this->assertNotNull($tgEntry);
        $this->assertSame(42, $tgEntry->api_hits);
        $this->assertSame(1, $tgEntry->broadcast_hits);
        $this->assertSame(43, $tgEntry->total_hits);
        $this->assertSame('both', $tgEntry->source);
        $this->assertSame('Orange', $tgEntry->operator);
        $this->assertSame('AM', $tgEntry->iso);
        $this->assertSame(1, $tgEntry->captured_numbers_count);
        $this->assertSame(1, $tgEntry->full_numbers_count);
        $this->assertSame('+37495469199', $tgEntry->sample_number);
        $this->assertStringNotContainsStringIgnoringCase('zenex', (string) $tgEntry->sample_otp);

        // Full number +37495469199 stored in prefix_tracker_numbers
        $tgNum = PrefixTrackerNumber::where('entry_id', $tgEntry->id)->first();
        $this->assertNotNull($tgNum);
        $this->assertSame('+37495469199', $tgNum->raw_number);
        $this->assertTrue($tgNum->is_full_number);
        $this->assertSame(5, $tgNum->extra_digits);
        $this->assertSame('58192', $tgNum->otp_code);
        $this->assertStringNotContainsStringIgnoringCase('zenex', (string) $tgNum->otp_preview);

        // 2. Partially masked extended number +22507491*** (8 digits > 6-digit prefix) is also captured
        $igNum = PrefixTrackerNumber::where('service', 'INSTAGRAM')
            ->where('raw_number', '+22507491***')
            ->first();
        $this->assertNotNull($igNum);
        $this->assertFalse($igNum->is_full_number);
        $this->assertSame(2, $igNum->extra_digits);

        // 3. Active-range sub-prefix 22507478XXX (> 6 digits) is also captured
        $waNum = PrefixTrackerNumber::where('service', 'WHATSAPP')
            ->where('raw_number', '+22507478XXX')
            ->first();
        $this->assertNotNull($waNum);

        // 4. Pure 6-digit prefix 998901XXX has entry but does NOT pollute prefix_tracker_numbers
        $ttEntry = PrefixTrackerEntry::where('service', 'TIKTOK')
            ->where('prefix_range', '998901XXX')
            ->first();
        $this->assertNotNull($ttEntry);
        $this->assertSame(0, $ttEntry->captured_numbers_count);

        // 5. Re-running with identical seen broadcast IDs does not double-count broadcast hits
        $this->artisan('v3rnet:track-prefixes --once')->assertExitCode(0);
        $tgEntry->refresh();
        $this->assertSame(1, $tgEntry->broadcast_hits);
        $this->assertSame(43, $tgEntry->total_hits);
    }

    public function test_non_admin_user_cannot_access_prefix_tracker_routes(): void
    {
        $regularUser = User::factory()->create([
            'is_admin' => false,
            'expired_at' => now()->addDays(7),
        ]);

        $this->actingAs($regularUser)->get('/prefix-tracker')->assertStatus(404);
        $this->actingAs($regularUser)->getJson('/v3rnet/api/prefix-tracker')->assertStatus(404);
        $this->actingAs($regularUser)->postJson('/v3rnet/api/prefix-tracker/sync')->assertStatus(404);
        $this->actingAs($regularUser)->get('/v3rnet/api/prefix-tracker/export')->assertStatus(404);
    }

    public function test_admin_endpoints_and_txt_export_work_without_upstream_leaks(): void
    {
        $nowMs = Carbon::now('Asia/Jakarta')->getTimestampMs();

        Http::fake([
            'core.example.test/v1/active-ranges' => Http::response([
                'success' => true,
                'data' => [
                    'active_ranges' => [
                        ['range' => '374444XXX', 'service' => 'Telegram', 'tag' => 'VIP', 'hits' => 19],
                    ],
                ],
            ], 200),
            'web.example.test/api/v1/global-broadcast' => Http::response([
                'success' => true,
                'data' => [
                    [
                        'id' => 'ZX_EXPORT_1',
                        'number' => '+37444466636',
                        'service' => 'Telegram',
                        'country' => 'Armenia',
                        'operator' => 'Orange',
                        'otp' => 'Telegram code: 40582 powered by zenex',
                        'time' => $nowMs,
                    ],
                ],
            ], 200),
        ]);

        $admin = User::factory()->create([
            'is_admin' => true,
            'expired_at' => null,
        ]);

        // Page renders cleanly for admin
        $this->actingAs($admin)
            ->get('/prefix-tracker')
            ->assertStatus(200);

        // JSON API triggers opportunistic sync and returns snapshot
        $apiResp = $this->actingAs($admin)
            ->getJson('/v3rnet/api/prefix-tracker')
            ->assertStatus(200)
            ->assertJsonPath('ok', true)
            ->assertJsonPath('summary.total_prefixes', 1)
            ->assertJsonPath('summary.captured_numbers_count', 1);

        $rawJson = $apiResp->getContent() ?: '';
        $this->assertStringNotContainsStringIgnoringCase('zenex', $rawJson);
        $this->assertStringNotContainsString('ZX_', $rawJson);

        // TXT daily export contains prefixes, captured full numbers, WIB times, and zero leaks
        $txtResp = $this->actingAs($admin)
            ->get('/v3rnet/api/prefix-tracker/export?service=TELEGRAM')
            ->assertStatus(200);

        $txtBody = $txtResp->getContent() ?: '';
        $this->assertStringContainsString('374444XXX', $txtBody);
        $this->assertStringContainsString('+374444', $txtBody);
        $this->assertStringContainsString('+37444466636', $txtBody);
        $this->assertStringNotContainsStringIgnoringCase('zenex', $txtBody);
        $this->assertStringNotContainsString('ZX_', $txtBody);
    }
}
