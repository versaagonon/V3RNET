<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserAccessLog;
use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Services\AccessMonitorService;
use App\Support\RealtimeBridge;
use App\Support\SiteSettings;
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
        $response->assertHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
        $response->assertHeader('Cross-Origin-Resource-Policy', 'same-origin');
        $this->assertStringContainsString("frame-ancestors 'none'", (string) $response->headers->get('Content-Security-Policy'));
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

    public function test_realtime_bridge_rejects_empty_app_key_and_banned_users(): void
    {
        $user = User::factory()->create(['is_admin' => false, 'is_banned' => false]);
        $this->assertNotEmpty(RealtimeBridge::issueToken($user));

        $bannedUser = User::factory()->create(['is_admin' => false, 'is_banned' => true]);
        $this->assertSame('', RealtimeBridge::issueToken($bannedUser));

        $origKey = config('app.key');
        try {
            config(['app.key' => '']);
            $this->assertSame('', RealtimeBridge::rawAppKey());
            $this->assertSame('', RealtimeBridge::issueToken($user));
        } finally {
            config(['app.key' => $origKey]);
        }
    }

    public function test_site_settings_rejects_javascript_and_data_uri_schemes(): void
    {
        $this->assertSame(
            SiteSettings::DEFAULT_COMMUNITY_URL,
            SiteSettings::normalizeCommunityUrl('javascript:alert(1)')
        );
        $this->assertSame(
            SiteSettings::DEFAULT_COMMUNITY_URL,
            SiteSettings::normalizeCommunityUrl('data:text/html,<script>alert(1)</script>')
        );
        $this->assertSame(
            'https://t.me/v3rnet_group',
            SiteSettings::normalizeCommunityUrl('@v3rnet_group')
        );
    }

    public function test_access_monitor_detects_web_clone_webdriver_spoofing_and_hardware_account_sharing(): void
    {
        $cloneVictim = User::factory()->create(['is_admin' => false]);
        $botUser = User::factory()->create(['is_admin' => false]);
        $sharedUser = User::factory()->create(['is_admin' => false]);
        $spoofUser = User::factory()->create(['is_admin' => false]);

        // 1. Reverse-Proxy Web Clone / Foreign Origin detection
        $this->actingAs($cloneVictim)
            ->withHeaders([
                'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
                'Accept-Language' => 'id-ID,id;q=0.9',
                'X-Requested-With' => 'XMLHttpRequest',
                'Origin' => 'https://evil-v3rnet-clone.xyz',
                'X-V3R-HW' => json_encode([
                    'hw' => '11223344',
                    'sc' => '1920x1080@1',
                    'c' => 8,
                    'm' => 16,
                    'g' => 'RTX 3060',
                    'tz' => 'Asia/Jakarta',
                    'wd' => 0,
                    'fr' => 0,
                    'h' => 'evil-v3rnet-clone.xyz',
                ]),
            ])
            ->getJson('/v3rnet/api/account-status')
            ->assertOk();

        $this->assertTrue(
            UserAccessLog::where('user_id', $cloneVictim->id)
                ->where('event_type', 'web_clone_detected')
                ->exists()
        );

        // 2. Stealth WebDriver / Headless GPU bot detection
        $this->flushHeaders();
        $this->actingAs($botUser)
            ->withHeaders([
                'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
                'Accept-Language' => 'en-US,en;q=0.9',
                'X-Requested-With' => 'XMLHttpRequest',
                'X-V3R-HW' => json_encode([
                    'hw' => 'deadbeef',
                    'sc' => '800x600@1',
                    'c' => 4,
                    'm' => 4,
                    'g' => 'Google SwiftShader',
                    'tz' => 'UTC',
                    'wd' => 1,
                    'fr' => 0,
                    'h' => 'localhost',
                ]),
            ])
            ->getJson('/v3rnet/api/account-status')
            ->assertOk();

        $this->assertTrue(
            UserAccessLog::where('user_id', $botUser->id)
                ->where('event_type', 'script_detected')
                ->exists()
        );

        // 3. Proxy / IP Header Spoofing from untrusted direct public peer
        $this->flushHeaders();
        $this->actingAs($spoofUser)
            ->withServerVariables(['REMOTE_ADDR' => '198.51.100.77'])
            ->withHeaders([
                'CF-Connecting-IP' => '36.70.10.20',
                'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
                'Accept-Language' => 'id-ID',
                'X-Requested-With' => 'XMLHttpRequest',
            ])
            ->getJson('/v3rnet/api/account-status')
            ->assertOk();

        $this->assertTrue(
            UserAccessLog::where('user_id', $spoofUser->id)
                ->where('event_type', 'header_spoofing')
                ->where('ip_address', '198.51.100.77')
                ->exists()
        );

        // 4. Two distinct physical desktops (different hardware signatures & IPs) sharing 1 account
        $this->flushHeaders();
        $this->actingAs($sharedUser)
            ->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->withHeaders([
                'CF-Connecting-IP' => '114.122.10.11',
                'CF-IPCountry' => 'ID',
                'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
                'Accept-Language' => 'id-ID',
                'X-Requested-With' => 'XMLHttpRequest',
                'X-V3R-HW' => json_encode([
                    'hw' => 'aaaa1111',
                    'sc' => '1920x1080@1',
                    'c' => 12,
                    'm' => 16,
                    'g' => 'RTX 4060',
                    'tz' => 'Asia/Jakarta',
                ]),
            ])
            ->getJson('/v3rnet/api/account-status')
            ->assertOk();

        // Flush session to simulate 2nd person logging into their own browser session on another PC
        $this->app['session']->flush();
        $this->flushHeaders();

        $this->actingAs($sharedUser)
            ->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->withHeaders([
                'CF-Connecting-IP' => '180.244.55.66',
                'CF-IPCountry' => 'ID',
                'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
                'Accept-Language' => 'id-ID',
                'X-Requested-With' => 'XMLHttpRequest',
                'X-V3R-HW' => json_encode([
                    'hw' => 'bbbb2222',
                    'sc' => '1366x768@1.25',
                    'c' => 4,
                    'm' => 8,
                    'g' => 'Intel UHD 620',
                    'tz' => 'Asia/Jakarta',
                ]),
            ])
            ->getJson('/v3rnet/api/account-status')
            ->assertOk();

        $snap = app(AccessMonitorService::class)->buildAdminSnapshot('Asia/Jakarta');
        $byId = collect($snap['users'])->keyBy('id');

        $this->assertSame('web_clone', $byId[$cloneVictim->id]['verdict_code']);
        $this->assertSame('bot_forwarder', $byId[$botUser->id]['verdict_code']);
        $this->assertSame('confirmed_share', $byId[$sharedUser->id]['verdict_code']);
        $this->assertGreaterThanOrEqual(2, $snap['summary']['clone_web_users']);
    }
}
