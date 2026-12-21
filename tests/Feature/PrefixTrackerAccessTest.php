<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Services\PrefixTrackerService;
use App\Services\ZenexApiService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class PrefixTrackerAccessTest extends TestCase
{
    use RefreshDatabase;

    public function test_guest_is_redirected_from_prefix_tracker(): void
    {
        $this->get('/prefix-tracker')->assertRedirect('/login');
        $this->getJson('/v3rnet/api/prefix-tracker')->assertUnauthorized();
    }

    public function test_regular_user_cannot_access_prefix_tracker_page_or_apis(): void
    {
        $user = User::factory()->create(['role' => 'user', 'is_admin' => false]);

        $this->actingAs($user)->get('/prefix-tracker')->assertNotFound();
        $this->actingAs($user)->getJson('/v3rnet/api/prefix-tracker')->assertNotFound();
        $this->actingAs($user)->postJson('/v3rnet/api/prefix-tracker/sync')->assertNotFound();
        $this->actingAs($user)->get('/v3rnet/api/prefix-tracker/export')->assertNotFound();
    }

    public function test_vvip_and_admin_can_access_prefix_tracker(): void
    {
        $vvip = User::factory()->create(['role' => 'vvip', 'is_admin' => false]);
        $admin = User::factory()->create(['role' => 'admin', 'is_admin' => true]);

        $this->actingAs($vvip)->get('/prefix-tracker')->assertOk();
        $this->actingAs($vvip)->getJson('/v3rnet/api/prefix-tracker')->assertOk();

        $this->actingAs($admin)->get('/prefix-tracker')->assertOk();
        $this->actingAs($admin)->getJson('/v3rnet/api/prefix-tracker')->assertOk();
    }

    public function test_prefix_tracker_classifies_telegram_otp_formats(): void
    {
        $service = app(PrefixTrackerService::class);

        $this->assertSame(
            'TELEGRAM',
            $service->classifyService('OTHER', 'Login code: 50874. Do not give this code to anyone.')
        );
        $this->assertSame('TELEGRAM', $service->classifyService('TG', 'Code 12345'));
        $this->assertSame('WHATSAPP', $service->classifyService('WA', 'Your WhatsApp code is 998-112'));
    }

    public function test_archived_previous_day_hides_non_success_for_non_admin_but_keeps_all_for_admin(): void
    {
        $yesterday = now('Asia/Jakarta')->subDay()->format('Y-m-d');
        $yesterdayUtc = now('Asia/Jakarta')->subDay()->startOfDay()->addHours(12)->utc();

        $member = User::factory()->create(['role' => 'vvip', 'is_admin' => false]);
        $admin = User::factory()->create(['role' => 'admin', 'is_admin' => true]);

        foreach ([$member, $admin] as $u) {
            UserNumber::create([
                'user_id' => $u->id,
                'range_used' => '266686XXX',
                'number' => '26668666666',
                'full_number' => '+26668666666',
                'copy_value' => '26668666666',
                'country' => 'Lesotho',
                'operator' => 'ECONET',
                'iso' => 'LS',
                'status' => 'success',
                'requested_at' => $yesterdayUtc,
            ]);
            UserNumber::create([
                'user_id' => $u->id,
                'range_used' => '223966XXX',
                'number' => '22396666666',
                'full_number' => '+22396666666',
                'copy_value' => '22396666666',
                'country' => 'Mali',
                'operator' => 'Orange',
                'iso' => 'ML',
                'status' => 'failed',
                'requested_at' => $yesterdayUtc,
            ]);
        }

        $memberRes = $this->actingAs($member)->getJson("/v3rnet/api/otps?date={$yesterday}&tz=Asia/Jakarta");
        $memberRes->assertOk()
            ->assertJsonPath('archive.is_today', false)
            ->assertJsonCount(1, 'queue')
            ->assertJsonPath('queue.0.status', 'success');

        $adminRes = $this->actingAs($admin)->getJson("/v3rnet/api/otps?date={$yesterday}&tz=Asia/Jakarta");
        $adminRes->assertOk()
            ->assertJsonPath('archive.is_today', false)
            ->assertJsonCount(2, 'queue');
    }

    public function test_list_success_prefix_is_strictly_admin_only_and_returns_numbers_with_otps_and_countries(): void
    {
        $user = User::factory()->create(['role' => 'user', 'is_admin' => false]);
        $vvip = User::factory()->create(['role' => 'vvip', 'is_admin' => false]);
        $admin = User::factory()->create(['role' => 'admin', 'is_admin' => true]);

        $numId = UserNumber::create([
            'user_id' => $user->id,
            'range_used' => '62812XXX',
            'number' => '628123456789',
            'full_number' => '+628123456789',
            'copy_value' => '628123456789',
            'country' => 'Unknown',
            'operator' => 'Telkomsel',
            'iso' => null,
            'status' => 'success',
            'requested_at' => now(),
        ]);

        UserOtp::create([
            'user_id' => $user->id,
            'user_number_id' => $numId->id,
            'nid' => 'V3R_1',
            'dedup_key' => 'nid:V3R_1',
            'number' => '628123456789',
            'otp' => 'Login code: 77412. Do not give this code to anyone.',
            'extracted_code' => '77412',
            'country' => 'Unknown',
            'operator' => 'Telkomsel',
            'otp_created_at' => now()->format('Y-m-d H:i:s'),
            'is_read' => true,
            'is_cleared' => true, // Even cleared user history remains visible to Admin
        ]);

        UserOtp::create([
            'user_id' => $vvip->id,
            'user_number_id' => null,
            'nid' => 'V3R_2',
            'dedup_key' => 'nid:V3R_2',
            'number' => '2250709112233',
            'otp' => 'Your WhatsApp code: 889-120',
            'extracted_code' => '889120',
            'country' => 'Ivory Coast',
            'operator' => 'Orange',
            'otp_created_at' => now()->format('Y-m-d H:i:s'),
            'is_read' => false,
            'is_cleared' => false,
        ]);

        // Guest, Regular User, and VVIP are blocked
        $this->get('/list-success-prefix')->assertRedirect('/login');
        $this->actingAs($user)->get('/list-success-prefix')->assertNotFound();
        $this->actingAs($user)->getJson('/v3rnet/api/list-success-prefix')->assertNotFound();
        $this->actingAs($vvip)->get('/list-success-prefix')->assertNotFound();
        $this->actingAs($vvip)->getJson('/v3rnet/api/list-success-prefix')->assertNotFound();

        // Admin can access both Inertia page and JSON API
        $this->actingAs($admin)->get('/list-success-prefix')->assertOk();
        $apiRes = $this->actingAs($admin)->getJson('/v3rnet/api/list-success-prefix');
        $apiRes->assertOk()
            ->assertJsonPath('ok', true)
            ->assertJsonPath('total_count', 2)
            ->assertJsonPath('unique_numbers_count', 2)
            ->assertJsonPath('unique_countries_count', 2)
            ->assertJsonPath('items.0.number', '+2250709112233')
            ->assertJsonPath('items.0.otp', 'Your WhatsApp code: 889-120')
            ->assertJsonPath('items.0.platform', 'WHATSAPP')
            ->assertJsonPath('items.0.extracted_code', '889120')
            ->assertJsonPath('items.0.hit_count', 1)
            ->assertJsonPath('items.0.iso', 'CI')
            ->assertJsonPath('items.1.number', '+628123456789')
            ->assertJsonPath('items.1.platform', 'TELEGRAM')
            ->assertJsonPath('items.1.extracted_code', '77412')
            ->assertJsonPath('items.1.country', 'Indonesia')
            ->assertJsonPath('items.1.iso', 'ID');
    }

    public function test_list_success_prefix_supports_date_filtering_platform_detection_and_hit_counts(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'is_admin' => true]);
        $todayLocal = now('Asia/Jakarta')->format('Y-m-d');
        $yesterdayLocal = now('Asia/Jakarta')->subDay()->format('Y-m-d');
        $todayUtc = now('Asia/Jakarta')->startOfDay()->addHours(10)->utc()->format('Y-m-d H:i:s');
        $yesterdayUtc = now('Asia/Jakarta')->subDay()->startOfDay()->addHours(10)->utc()->format('Y-m-d H:i:s');

        // Same number hits twice today (Telegram)
        UserOtp::create([
            'user_id' => $admin->id,
            'user_number_id' => null,
            'nid' => 'V3R_H1',
            'dedup_key' => 'nid:V3R_H1',
            'number' => '628111222333',
            'otp' => 'Login code: 11223. Do not give this code to anyone.',
            'extracted_code' => '11223',
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'otp_created_at' => $todayUtc,
            'is_read' => false,
            'is_cleared' => false,
        ]);

        UserOtp::create([
            'user_id' => $admin->id,
            'user_number_id' => null,
            'nid' => 'V3R_H2',
            'dedup_key' => 'nid:V3R_H2',
            'number' => '628111222333',
            'otp' => 'Login code: 44556. Do not give this code to anyone.',
            'extracted_code' => '44556',
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'otp_created_at' => $todayUtc,
            'is_read' => false,
            'is_cleared' => false,
        ]);

        // Different number hits yesterday (WhatsApp)
        UserOtp::create([
            'user_id' => $admin->id,
            'user_number_id' => null,
            'nid' => 'V3R_Y1',
            'dedup_key' => 'nid:V3R_Y1',
            'number' => '2250709000001',
            'otp' => 'Your WhatsApp code: 998-771',
            'extracted_code' => '998771',
            'country' => 'Ivory Coast',
            'operator' => 'Orange',
            'otp_created_at' => $yesterdayUtc,
            'is_read' => false,
            'is_cleared' => false,
        ]);

        $todayRes = $this->actingAs($admin)->getJson("/v3rnet/api/list-success-prefix?tz=Asia/Jakarta&date={$todayLocal}");
        $todayRes->assertOk()
            ->assertJsonPath('selected_date', $todayLocal)
            ->assertJsonPath('total_count', 2)
            ->assertJsonPath('unique_numbers_count', 1)
            ->assertJsonPath('items.0.hit_count', 2)
            ->assertJsonPath('items.0.platform', 'TELEGRAM')
            ->assertJsonPath('items.0.date_local', $todayLocal)
            ->assertJsonPath('platforms.0.platform', 'TELEGRAM')
            ->assertJsonPath('platforms.0.count', 2);

        $yesterdayRes = $this->actingAs($admin)->getJson("/v3rnet/api/list-success-prefix?tz=Asia/Jakarta&date={$yesterdayLocal}");
        $yesterdayRes->assertOk()
            ->assertJsonPath('selected_date', $yesterdayLocal)
            ->assertJsonPath('total_count', 1)
            ->assertJsonPath('unique_numbers_count', 1)
            ->assertJsonPath('items.0.hit_count', 1)
            ->assertJsonPath('items.0.platform', 'WHATSAPP')
            ->assertJsonPath('items.0.date_local', $yesterdayLocal);
    }

    public function test_exact_full_phone_number_out_of_stock_returns_in_single_upstream_call(): void
    {
        config([
            'services.zenex.api_key' => 'test-key',
            'services.zenex.core_url' => 'https://upstream.test',
        ]);

        $user = User::factory()->create();

        Http::fake([
            '*' => Http::response([
                'message' => 'Out of stock',
                'data' => null,
            ], 400),
        ]);

        $service = app(ZenexApiService::class);
        $res = $service->provisionNumberForUser($user->id, '225071234567', false, false);

        $this->assertFalse($res['ok']);
        Http::assertSentCount(1);
    }
}
