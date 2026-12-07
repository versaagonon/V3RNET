<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserNumber;
use App\Services\PrefixTrackerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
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
}
