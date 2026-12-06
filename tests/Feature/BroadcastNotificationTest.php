<?php

namespace Tests\Feature;

use App\Models\BroadcastMessage;
use App\Models\User;
use App\Services\ZenexApiService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class BroadcastNotificationTest extends TestCase
{
    use RefreshDatabase;

    public function test_non_admin_cannot_access_or_manage_announcements(): void
    {
        $user = User::factory()->create(['role' => 'user']);
        $vvip = User::factory()->create(['role' => 'vvip']);

        $this->actingAs($user)->get('/announcements')->assertNotFound();
        $this->actingAs($vvip)->get('/announcements')->assertNotFound();

        $this->actingAs($user)->post('/announcements', [
            'title' => 'Blocked',
            'body' => 'Nope',
            'category' => 'info',
            'target_audience' => 'all',
        ])->assertNotFound();
    }

    public function test_admin_can_create_and_delete_broadcast_message(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'is_admin' => true]);

        $response = $this->actingAs($admin)->post('/announcements', [
            'title' => 'Maintenance Window',
            'body' => 'Server core upgrade at 02:00 WIB.',
            'category' => 'maintenance',
            'target_audience' => 'all',
            'is_pinned' => true,
        ]);

        $response->assertRedirect(route('announcements.index'));

        $this->assertDatabaseHas('broadcast_messages', [
            'sender_id' => $admin->id,
            'title' => 'Maintenance Window',
            'category' => 'maintenance',
            'target_audience' => 'all',
            'is_pinned' => 1,
        ]);

        $message = BroadcastMessage::firstOrFail();

        $this->actingAs($admin)
            ->delete(route('announcements.destroy', $message))
            ->assertRedirect(route('announcements.index'));

        $this->assertDatabaseMissing('broadcast_messages', ['id' => $message->id]);
    }

    public function test_audience_scoping_and_mark_read_flow(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'is_admin' => true]);
        $vvip = User::factory()->create(['role' => 'vvip']);
        $regular = User::factory()->create(['role' => 'user']);

        $msgAll = BroadcastMessage::create([
            'sender_id' => $admin->id,
            'title' => 'For Everyone',
            'body' => 'Hello all users',
            'category' => 'info',
            'target_audience' => 'all',
            'is_pinned' => false,
        ]);

        $msgVvip = BroadcastMessage::create([
            'sender_id' => $admin->id,
            'title' => 'VVIP Only',
            'body' => 'Special VVIP update',
            'category' => 'update',
            'target_audience' => 'vvip',
            'is_pinned' => true,
        ]);

        $msgUser = BroadcastMessage::create([
            'sender_id' => $admin->id,
            'title' => 'Standard User Only',
            'body' => 'Standard notice',
            'category' => 'important',
            'target_audience' => 'user',
            'is_pinned' => false,
        ]);

        // VVIP sees 'all' + 'vvip' (2 unread)
        $vvipRes = $this->actingAs($vvip)->getJson('/v3rnet/api/notifications');
        $vvipRes->assertOk()->assertJsonPath('unread_count', 2);
        $vvipIds = collect($vvipRes->json('items'))->pluck('id')->all();
        $this->assertContains($msgAll->id, $vvipIds);
        $this->assertContains($msgVvip->id, $vvipIds);
        $this->assertNotContains($msgUser->id, $vvipIds);

        // Regular user sees 'all' + 'user' (2 unread)
        $userRes = $this->actingAs($regular)->getJson('/v3rnet/api/notifications');
        $userRes->assertOk()->assertJsonPath('unread_count', 2);
        $userIds = collect($userRes->json('items'))->pluck('id')->all();
        $this->assertContains($msgAll->id, $userIds);
        $this->assertContains($msgUser->id, $userIds);
        $this->assertNotContains($msgVvip->id, $userIds);

        // Mark one read for VVIP -> unread_count becomes 1
        $this->actingAs($vvip)
            ->postJson("/v3rnet/api/notifications/{$msgVvip->id}/read")
            ->assertOk()
            ->assertJsonPath('unread_count', 1);

        // Mark all read for VVIP -> unread_count becomes 0
        $this->actingAs($vvip)
            ->postJson('/v3rnet/api/notifications/read-all')
            ->assertOk()
            ->assertJsonPath('unread_count', 0);

        $this->actingAs($vvip)
            ->getJson('/v3rnet/api/notifications')
            ->assertOk()
            ->assertJsonPath('unread_count', 0);
    }

    public function test_smart_wildcard_probes_single_x_mask_like_960999999x99(): void
    {
        config([
            'services.zenex.api_key' => 'test-key',
            'services.zenex.core_url' => 'https://upstream.test',
        ]);

        $user = User::factory()->create();

        Http::fake(function (HttpClientRequest $request) {
            $range = (string) ($request->data()['range'] ?? '');
            if ($range === '960999999X99') {
                return Http::response([
                    'message' => 'Invalid Range',
                    'data' => null,
                ], 400);
            }

            return Http::response([
                'message' => 'OK',
                'data' => [
                    'full_number' => '+960999999499',
                    'number' => '960999999499',
                    'copy' => '960999999499',
                    'country' => 'Maldives',
                    'operator' => 'Dhiraagu',
                ],
            ], 200);
        });

        $service = app(ZenexApiService::class);
        $result = $service->provisionNumberForUser($user->id, '960999999X99', true, false);

        $this->assertTrue($result['ok']);
        $this->assertSame('960999999499', $result['data']['number']);
        Http::assertSentCount(2);
    }

    public function test_smart_wildcard_falls_back_to_xxx_for_partial_numeric_prefix(): void
    {
        config([
            'services.zenex.api_key' => 'test-key',
            'services.zenex.core_url' => 'https://upstream.test',
        ]);

        $user = User::factory()->create();

        Http::fake(function (HttpClientRequest $request) {
            $range = (string) ($request->data()['range'] ?? '');
            if ($range === '960999999') {
                return Http::response([
                    'message' => 'Invalid Range',
                    'data' => null,
                ], 400);
            }

            if ($range === '960999999XXX') {
                return Http::response([
                    'message' => 'OK',
                    'data' => [
                        'full_number' => '+960999999123',
                        'number' => '960999999123',
                        'copy' => '960999999123',
                        'country' => 'Maldives',
                        'operator' => 'Ooredoo',
                    ],
                ], 200);
            }

            return Http::response(['message' => 'Not found', 'data' => null], 404);
        });

        $service = app(ZenexApiService::class);
        $result = $service->provisionNumberForUser($user->id, '960999999', true, false);

        $this->assertTrue($result['ok']);
        $this->assertSame('960999999123', $result['data']['number']);
    }
}
