<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class UsernameAuthTest extends TestCase
{
    use RefreshDatabase;

    public function test_admin_can_create_and_update_user_with_username(): void
    {
        $admin = User::factory()->create(['is_admin' => true]);

        $this->actingAs($admin)
            ->post('/users', [
                'name' => 'Operator Versaa',
                'username' => '@Versaa_01',
                'email' => 'versaa01@v3rnet.io',
                'phone_number' => '62812345678',
                'password' => 'SecretPass123!',
                'duration' => '1month',
            ])
            ->assertRedirect();

        $created = User::where('email', 'versaa01@v3rnet.io')->first();
        $this->assertNotNull($created);
        $this->assertSame('versaa_01', $created->username);

        $this->actingAs($admin)
            ->patch("/users/{$created->id}", [
                'name' => 'Operator Versaa Updated',
                'username' => 'versaa.pro',
                'email' => 'versaa01@v3rnet.io',
                'phone_number' => '62812345678',
                'duration' => 'unchanged',
            ])
            ->assertRedirect();

        $created->refresh();
        $this->assertSame('versaa.pro', $created->username);
    }

    public function test_user_can_login_using_username_or_email(): void
    {
        $user = User::factory()->create([
            'username' => 'versaa_vip',
            'email' => 'vip@v3rnet.io',
            'password' => Hash::make('StrongPass123!'),
            'is_admin' => false,
            'expired_at' => now()->addDays(30),
        ]);

        // 1. Login via plain username
        $this->post('/login', [
            'email' => 'versaa_vip',
            'password' => 'StrongPass123!',
        ])->assertRedirect('/dashboard');
        $this->assertAuthenticatedAs($user);
        $this->post('/logout');

        // 2. Login via case-insensitive @username
        $this->post('/login', [
            'email' => '@VERSAA_VIP',
            'password' => 'StrongPass123!',
        ])->assertRedirect('/dashboard');
        $this->assertAuthenticatedAs($user);
        $this->post('/logout');

        // 3. Login via email still works seamlessly
        $this->post('/login', [
            'email' => 'vip@v3rnet.io',
            'password' => 'StrongPass123!',
        ])->assertRedirect('/dashboard');
        $this->assertAuthenticatedAs($user);
        $this->post('/logout');

        // 4. Wrong password on username rejects cleanly
        $this->post('/login', [
            'email' => 'versaa_vip',
            'password' => 'WrongPass',
        ])->assertSessionHasErrors('email');
        $this->assertGuest();
    }

    public function test_profile_update_supports_username(): void
    {
        $user = User::factory()->create([
            'username' => 'old_user',
            'email' => 'profile@v3rnet.io',
            'expired_at' => now()->addDays(10),
        ]);

        $this->actingAs($user)
            ->patch('/profile', [
                'name' => 'New Name',
                'username' => '@New_User99',
                'email' => 'profile@v3rnet.io',
            ])
            ->assertRedirect('/profile');

        $user->refresh();
        $this->assertSame('new_user99', $user->username);
    }

    public function test_admin_can_assign_vvip_role_without_granting_admin_privileges(): void
    {
        $admin = User::factory()->create(['is_admin' => true, 'role' => 'admin']);

        $this->actingAs($admin)
            ->post('/users', [
                'name' => 'Sultan VVIP',
                'username' => 'vvip_member',
                'email' => 'vvip@v3rnet.io',
                'password' => 'SecretPass123!',
                'duration' => '1month',
                'role' => 'vvip',
            ])
            ->assertRedirect();

        $vvipUser = User::where('username', 'vvip_member')->first();
        $this->assertNotNull($vvipUser);
        $this->assertSame('vvip', $vvipUser->role);
        $this->assertFalse((bool) $vvipUser->is_admin);

        // VVIP role is strictly a role badge — it still cannot access Admin routes
        $this->actingAs($vvipUser)->get('/users')->assertStatus(404);
        $this->actingAs($vvipUser)->get('/prefix-tracker')->assertStatus(404);
        $this->actingAs($vvipUser)->get('/dashboard')->assertStatus(200);
    }
}
