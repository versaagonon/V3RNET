<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_security_headers_are_attached_on_web_responses(): void
    {
        $response = $this->get('/');

        $response->assertHeader('X-Frame-Options', 'DENY');
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $response->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $response->assertHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    }

    public function test_non_admin_cannot_access_users_management(): void
    {
        $user = User::factory()->create([
            'is_admin' => false,
            'expired_at' => now()->addDays(7),
        ]);

        $this->actingAs($user)->get('/users')->assertStatus(404);
    }

    public function test_expired_user_session_is_invalidated_and_json_returns_403(): void
    {
        $expiredUser = User::factory()->create([
            'is_admin' => false,
            'expired_at' => now()->subDay(),
        ]);

        $this->actingAs($expiredUser)
            ->getJson('/v3rnet/api/otps')
            ->assertStatus(403)
            ->assertJson(['ok' => false]);

        $this->assertGuest();
    }

    public function test_admin_cannot_modify_another_admin_via_user_controller(): void
    {
        $adminA = User::factory()->create(['is_admin' => true]);
        $adminB = User::factory()->create(['is_admin' => true]);

        $this->actingAs($adminA)
            ->patch("/users/{$adminB->id}", [
                'name' => 'Hacked',
                'email' => $adminB->email,
                'duration' => '7days',
            ])
            ->assertStatus(403);
    }

    public function test_services_config_has_no_hardcoded_zenex_api_key_fallback(): void
    {
        $rawConfig = file_get_contents(config_path('services.php')) ?: '';
        $this->assertStringNotContainsString('ZNX_', $rawConfig);
    }

    public function test_users_and_admin_only_see_their_own_numbers_and_otps(): void
    {
        $user1 = User::factory()->create(['is_admin' => false]);
        $user2 = User::factory()->create(['is_admin' => false]);
        $admin = User::factory()->create(['is_admin' => true]);

        $num1 = UserNumber::create([
            'user_id' => $user1->id,
            'range_used' => '374444XXX',
            'number' => '37444466636',
            'full_number' => '+37444466636',
            'copy_value' => '+37444466636',
            'country' => 'Armenia',
            'operator' => 'Orange',
            'status' => 'success',
            'requested_at' => now()->subMinutes(5),
        ]);

        $otp1 = UserOtp::create([
            'user_id' => $user1->id,
            'user_number_id' => $num1->id,
            'nid' => 'V3R_USER1_0',
            'dedup_key' => 'nid:V3R_USER1_0',
            'number' => '37444466636',
            'otp' => 'Telegram code: 56859',
            'extracted_code' => '56859',
            'country' => 'Armenia',
            'operator' => 'Orange',
            'otp_created_at' => now()->subMinutes(5)->format('Y-m-d H:i:s'),
        ]);

        $num2 = UserNumber::create([
            'user_id' => $user2->id,
            'range_used' => '22507XXX',
            'number' => '22507000111',
            'full_number' => '+22507000111',
            'copy_value' => '+22507000111',
            'country' => 'Ivory Coast',
            'operator' => 'Orange',
            'status' => 'pending',
            'requested_at' => now()->subMinutes(2),
        ]);

        // Fake upstream returning User2's OTP + an unowned external CLI number OTP
        Http::fake([
            '*/v1/numsuccess/info' => Http::response([
                'data' => [
                    'otps' => [
                        [
                            'nid' => 'ZX_USER2_0',
                            'number' => '22507000111',
                            'otp' => 'Telegram code: 77889',
                            'country' => 'Ivory Coast',
                            'operator' => 'Orange',
                            'created_at' => now()->format('Y-m-d H:i:s'),
                        ],
                        [
                            'nid' => 'ZX_EXTERNAL_CLI',
                            'number' => '212600999888',
                            'otp' => 'Telegram code: 99999',
                            'country' => 'Morocco',
                            'operator' => 'IAM',
                            'created_at' => now()->format('Y-m-d H:i:s'),
                        ],
                    ],
                ],
            ], 200),
        ]);

        config([
            'services.zenex.api_key' => 'test_key',
            'services.zenex.core_url' => 'https://example.invalid',
        ]);

        // User 2 fetches OTPs -> sees ONLY User 2's OTP (NOT User 1's, NOT external CLI)
        $res2 = $this->actingAs($user2)->getJson('/v3rnet/api/otps')->assertStatus(200);
        $this->assertCount(1, $res2->json('queue'));
        $this->assertCount(1, $res2->json('otps'));
        $this->assertSame('22507000111', $res2->json('otps.0.number'));
        $this->assertSame('V3R_USER2_0', $res2->json('otps.0.nid'));

        // User 1 fetches OTPs -> sees ONLY User 1's OTP
        $res1 = $this->actingAs($user1)->getJson('/v3rnet/api/otps')->assertStatus(200);
        $this->assertCount(1, $res1->json('queue'));
        $this->assertCount(1, $res1->json('otps'));
        $this->assertSame('37444466636', $res1->json('otps.0.number'));

        // Admin fetches OTPs -> sees 0 (admin did not request these numbers)
        $resAdmin = $this->actingAs($admin)->getJson('/v3rnet/api/otps')->assertStatus(200);
        $this->assertCount(0, $resAdmin->json('queue'));
        $this->assertCount(0, $resAdmin->json('otps'));

        // IDOR prevention: User 2 cannot delete/fail/read User 1's records or clear User 1's history
        $this->actingAs($user2)->deleteJson("/v3rnet/api/numbers/{$num1->id}")->assertStatus(404);
        $this->actingAs($user2)->patchJson("/v3rnet/api/numbers/{$num1->id}/fail")->assertStatus(404);
        $this->actingAs($user2)->postJson("/v3rnet/api/otps/{$otp1->id}/read")->assertStatus(404);
        $this->actingAs($user2)->postJson('/v3rnet/api/otps/clear')->assertStatus(200);

        // User 1's data remains untouched after User 2 clears
        $this->assertDatabaseHas('user_numbers', ['id' => $num1->id, 'user_id' => $user1->id, 'is_cleared' => false]);
        $this->assertDatabaseHas('user_otps', ['id' => $otp1->id, 'user_id' => $user1->id, 'is_cleared' => false]);

        // User 2's cleared number stays hidden from UI queue while remaining permanently recorded for admin stats
        $this->assertDatabaseHas('user_numbers', ['id' => $num2->id, 'user_id' => $user2->id, 'is_cleared' => true]);
        $res2AfterClear = $this->actingAs($user2)->getJson('/v3rnet/api/otps')->assertStatus(200);
        $this->assertCount(0, $res2AfterClear->json('queue'));
        $this->assertCount(0, $res2AfterClear->json('otps'));

        // Admin User Management page records website users' total requests & total successes
        $this->actingAs($admin)
            ->get('/users')
            ->assertStatus(200)
            ->assertInertia(fn ($page) => $page
                ->component('Users/Index')
                ->where('stats.total_users', 2)
                ->where('stats.total_requests', 2)
                ->where('stats.total_success', 2)
            );
    }
}
