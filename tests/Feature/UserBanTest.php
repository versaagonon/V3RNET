<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class UserBanTest extends TestCase
{
    use RefreshDatabase;

    public function test_admin_can_ban_and_unban_user_without_deleting_user(): void
    {
        $admin = User::factory()->create();
        $admin->is_admin = true;
        $admin->save();

        $user = User::factory()->create([
            'name' => 'Target User',
            'email' => 'target@v3rnet.test',
        ]);

        $this->actingAs($admin)
            ->patch(route('users.update', $user->id), [
                'name' => $user->name,
                'username' => $user->username,
                'email' => $user->email,
                'duration' => 'banned',
                'ban_reason' => 'Terdeteksi spam request berlebih.',
            ])
            ->assertRedirect();

        $user->refresh();
        $this->assertTrue($user->is_banned);
        $this->assertNotNull($user->banned_at);
        $this->assertSame('Terdeteksi spam request berlebih.', $user->ban_reason);

        // Unban by restoring active duration
        $this->actingAs($admin)
            ->patch(route('users.update', $user->id), [
                'name' => $user->name,
                'username' => $user->username,
                'email' => $user->email,
                'duration' => '1month',
            ])
            ->assertRedirect();

        $user->refresh();
        $this->assertFalse($user->is_banned);
        $this->assertNull($user->ban_reason);
        $this->assertNull($user->banned_at);
    }

    public function test_banned_user_cannot_login_and_receives_banned_notice_flash(): void
    {
        $user = User::factory()->create([
            'email' => 'banned@v3rnet.test',
            'password' => Hash::make('secret123'),
        ]);
        $user->is_banned = true;
        $user->banned_at = now();
        $user->ban_reason = 'Melanggar aturan sistem.';
        $user->save();

        $response = $this->post(route('login'), [
            'email' => 'banned@v3rnet.test',
            'password' => 'secret123',
        ]);

        $response->assertRedirect(route('login'));
        $response->assertSessionHas('banned_notice', function ($notice) {
            return is_array($notice) && ($notice['reason'] ?? '') === 'Melanggar aturan sistem.';
        });
        $this->assertGuest();
    }

    public function test_logged_in_banned_user_is_blocked_on_refresh_and_pwa_polling(): void
    {
        $user = User::factory()->create();
        $user->is_banned = true;
        $user->banned_at = now();
        $user->ban_reason = 'Abuse API OTP.';
        $user->save();

        // Refreshing page while logged in
        $webResp = $this->actingAs($user)->get(route('dashboard'));
        $webResp->assertRedirect(route('login'));
        $webResp->assertSessionHas('banned_notice');
        $this->assertGuest();

        // Polling API from PWA
        $apiResp = $this->actingAs($user)->getJson(route('v3rnet.api.account-status'));
        $apiResp->assertStatus(403)
            ->assertJson([
                'ok' => false,
                'banned' => true,
                'ban_reason' => 'Abuse API OTP.',
            ]);
    }
}
