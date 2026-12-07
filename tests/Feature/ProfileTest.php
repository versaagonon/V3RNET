<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserNumber;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class ProfileTest extends TestCase
{
    use RefreshDatabase;

    public function test_profile_page_is_displayed(): void
    {
        $user = User::factory()->create();

        $response = $this
            ->actingAs($user)
            ->get('/profile');

        $response->assertOk();
    }

    public function test_profile_information_can_be_updated(): void
    {
        $user = User::factory()->create();

        $response = $this
            ->actingAs($user)
            ->patch('/profile', [
                'name' => 'Test User',
                'email' => 'test@example.com',
            ]);

        $response
            ->assertSessionHasNoErrors()
            ->assertRedirect('/profile');

        $user->refresh();

        $this->assertSame('Test User', $user->name);
        $this->assertSame('test@example.com', $user->email);
        $this->assertNull($user->email_verified_at);
    }

    public function test_email_verification_status_is_unchanged_when_the_email_address_is_unchanged(): void
    {
        $user = User::factory()->create();

        $response = $this
            ->actingAs($user)
            ->patch('/profile', [
                'name' => 'Test User',
                'email' => $user->email,
            ]);

        $response
            ->assertSessionHasNoErrors()
            ->assertRedirect('/profile');

        $this->assertNotNull($user->refresh()->email_verified_at);
    }

    public function test_user_can_delete_their_account(): void
    {
        $user = User::factory()->create();

        $response = $this
            ->actingAs($user)
            ->delete('/profile', [
                'password' => 'password',
            ]);

        $response
            ->assertSessionHasNoErrors()
            ->assertRedirect('/');

        $this->assertGuest();
        $this->assertNull($user->fresh());
    }

    public function test_correct_password_must_be_provided_to_delete_account(): void
    {
        $user = User::factory()->create();

        $response = $this
            ->actingAs($user)
            ->from('/profile')
            ->delete('/profile', [
                'password' => 'wrong-password',
            ]);

        $response
            ->assertSessionHasErrors('password')
            ->assertRedirect('/profile');

        $this->assertNotNull($user->fresh());
    }

    public function test_user_can_upload_and_delete_avatar_within_5mb_limit(): void
    {
        $user = User::factory()->create();
        $file = UploadedFile::fake()->image('avatar.png', 200, 200)->size(1024); // 1MB

        $response = $this
            ->actingAs($user)
            ->post('/profile/avatar', ['avatar' => $file]);

        $response
            ->assertSessionHasNoErrors()
            ->assertRedirect('/profile');

        $user->refresh();
        $this->assertNotNull($user->avatar_path);
        $fullPath = public_path(ltrim($user->avatar_path, '/'));
        $this->assertTrue(File::exists($fullPath));

        $deleteResponse = $this
            ->actingAs($user)
            ->delete('/profile/avatar');

        $deleteResponse
            ->assertSessionHasNoErrors()
            ->assertRedirect('/profile');

        $user->refresh();
        $this->assertNull($user->avatar_path);
        $this->assertFalse(File::exists($fullPath));
    }

    public function test_avatar_upload_rejects_files_larger_than_5mb(): void
    {
        $user = User::factory()->create();
        $oversized = UploadedFile::fake()->image('huge.png', 200, 200)->size(6000); // > 5120 KB

        $response = $this
            ->actingAs($user)
            ->from('/profile')
            ->post('/profile/avatar', ['avatar' => $oversized]);

        $response
            ->assertSessionHasErrors('avatar')
            ->assertRedirect('/profile');

        $this->assertNull($user->fresh()->avatar_path);
    }

    public function test_admin_users_stats_include_admin_requests(): void
    {
        $admin = User::factory()->create(['is_admin' => true, 'role' => 'admin']);

        UserNumber::create([
            'user_id' => $admin->id,
            'number' => '628123456789',
            'full_number' => '+628123456789',
            'copy_value' => '+628123456789',
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'range_used' => '62812',
            'status' => 'success',
            'requested_at' => now(),
        ]);

        $response = $this
            ->actingAs($admin)
            ->get('/users');

        $response->assertOk();
        $response->assertInertia(fn ($page) => $page
            ->where('stats.total_requests', 1)
            ->where('stats.total_success', 1)
        );
    }

    public function test_custom_404_page_renders_with_v3rnet_theme(): void
    {
        $response = $this->get('/rute-yang-tidak-ada-xyz-404');

        $response->assertStatus(404);
        $response->assertSee('HALAMAN TIDAK DITEMUKAN');
        $response->assertSee('/images/background/login2.gif');
        $response->assertSee('/images/logo.png');
    }

    public function test_admin_created_user_gets_default_avatar_and_shared_default_file_is_never_deleted(): void
    {
        $admin = User::factory()->create(['is_admin' => true, 'role' => 'admin']);

        $this->actingAs($admin)->post('/users', [
            'name' => 'Operator Default',
            'username' => 'operator_default_test',
            'email' => 'opdefault@example.com',
            'password' => 'StrongPass#1234',
            'duration' => '1month',
            'role' => 'user',
        ])->assertRedirect();

        $created = User::where('username', 'operator_default_test')->firstOrFail();
        $this->assertSame('images/profile/default.png', $created->avatar_path);
        $this->assertTrue(File::exists(public_path('images/profile/default.png')));

        // Removing avatar on this user clears avatar_path but preserves shared default.png on disk
        $this->actingAs($created)->delete('/profile/avatar')->assertRedirect('/profile');
        $this->assertNull($created->fresh()->avatar_path);
        $this->assertTrue(File::exists(public_path('images/profile/default.png')));
    }
}
