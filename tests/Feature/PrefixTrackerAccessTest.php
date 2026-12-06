<?php

namespace Tests\Feature;

use App\Models\User;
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
}
