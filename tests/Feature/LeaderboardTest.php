<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use Database\Seeders\LeaderboardSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class LeaderboardTest extends TestCase
{
    use RefreshDatabase;

    private function seedOtp(int $userId, string $suffix, bool $isCleared = false, ?\DateTimeInterface $createdAt = null): void
    {
        $otp = UserOtp::create([
            'user_id' => $userId,
            'nid' => 'nid-' . $suffix,
            'dedup_key' => 'dedup-' . $userId . '-' . $suffix,
            'number' => '628123456' . $suffix,
            'otp' => 'Your code is 123456',
            'extracted_code' => '123456',
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'otp_created_at' => now()->format('Y-m-d H:i:s'),
            'is_read' => false,
            'is_cleared' => $isCleared,
        ]);

        if ($createdAt !== null) {
            $otp->timestamps = false;
            $otp->forceFill(['created_at' => $createdAt, 'updated_at' => $createdAt])->save();
        }
    }

    private function seedNumber(int $userId, string $suffix, ?\DateTimeInterface $createdAt = null): void
    {
        $num = UserNumber::create([
            'user_id' => $userId,
            'range_used' => '628123XXX',
            'number' => '628123456' . $suffix,
            'full_number' => '+628123456' . $suffix,
            'copy_value' => '628123456' . $suffix,
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'iso' => 'ID',
            'status' => 'success',
        ]);

        if ($createdAt !== null) {
            $num->timestamps = false;
            $num->forceFill(['created_at' => $createdAt, 'updated_at' => $createdAt])->save();
        }
    }

    public function test_guest_cannot_access_leaderboard(): void
    {
        $this->get('/leaderboard')->assertRedirect('/login');
        $this->getJson('/v3rnet/api/leaderboard')->assertUnauthorized();
    }

    public function test_leaderboard_ranks_by_otp_hits_limits_top_20_and_reports_current_user_position(): void
    {
        $users = [];
        for ($i = 1; $i <= 22; $i++) {
            $users[$i] = User::factory()->create([
                'name' => "Hunter {$i}",
                'role' => $i === 1 ? 'vvip' : 'user',
            ]);
        }

        // User #1..#20 get descending OTP hits (21 down to 2), including cleared OTPs
        for ($i = 1; $i <= 20; $i++) {
            $hits = 22 - $i; // 21, 20, ..., 2
            for ($h = 1; $h <= $hits; $h++) {
                $this->seedOtp($users[$i]->id, "u{$i}-{$h}", $h % 2 === 0);
            }
            for ($n = 1; $n <= 10; $n++) {
                $this->seedNumber($users[$i]->id, "u{$i}-n{$n}");
            }
        }

        // User 21 gets 1 OTP hit out of 2 numbers -> 50.0% hit_rate -> rank #21
        $this->seedOtp($users[21]->id, 'u21-1');
        $this->seedNumber($users[21]->id, 'u21-n1');
        $this->seedNumber($users[21]->id, 'u21-n2');

        // User 22 gets 0 OTP hits -> rank #22
        $me = $users[21];

        $res = $this->actingAs($me)->getJson('/v3rnet/api/leaderboard?limit=20&period=all');
        $res->assertOk()
            ->assertJsonCount(20, 'entries')
            ->assertJsonPath('total_participants', 22)
            ->assertJsonPath('entries.0.id', $users[1]->id)
            ->assertJsonPath('entries.0.rank', 1)
            ->assertJsonPath('entries.0.total_hits', 21)
            ->assertJsonPath('entries.0.hit_rate', 210)
            ->assertJsonPath('me.id', $me->id)
            ->assertJsonPath('me.rank', 21)
            ->assertJsonPath('me.total_hits', 1)
            ->assertJsonPath('me.hit_rate', 50);

        $this->actingAs($me)
            ->get('/leaderboard')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Leaderboard/Index')
                ->has('initialLeaderboard.entries', 20)
                ->where('initialLeaderboard.me.rank', 21)
                ->where('initialLeaderboard.me.total_hits', 1)
            );
    }

    public function test_dashboard_includes_top_5_leaderboard_and_period_filter_works(): void
    {
        $top = User::factory()->create(['name' => 'Top Champion']);
        $viewer = User::factory()->create(['name' => 'Viewer User']);

        // Create 6 users with various OTPs
        $others = User::factory()->count(5)->create();

        // Top Champion: 2 OTPs today, 1 OTP 10 days ago
        $this->seedOtp($top->id, 't1');
        $this->seedOtp($top->id, 't2');
        $this->seedOtp($top->id, 'old1', false, now()->subDays(10));

        // Viewer gets 1 OTP today
        $this->seedOtp($viewer->id, 'v1');

        $this->actingAs($viewer)
            ->get('/dashboard')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page
                ->component('Dashboard')
                ->has('initialLeaderboard.entries', 5)
                ->where('initialLeaderboard.entries.0.id', $top->id)
                ->where('initialLeaderboard.entries.0.total_hits', 3)
                ->where('initialLeaderboard.me.id', $viewer->id)
            );

        // Today filter excludes the 10-day-old OTP
        $this->actingAs($viewer)
            ->getJson('/v3rnet/api/leaderboard?limit=5&period=today')
            ->assertOk()
            ->assertJsonPath('period', 'today')
            ->assertJsonPath('entries.0.id', $top->id)
            ->assertJsonPath('entries.0.total_hits', 2);
    }

    public function test_leaderboard_seeder_seeds_30_mixed_users_with_4_custom_and_26_default_avatars(): void
    {
        $this->seed(LeaderboardSeeder::class);

        $seededUsers = User::where('email', 'like', '%@v3rnet.seed.local')->get();
        $this->assertCount(30, $seededUsers);

        $customPhotos = [
            'images/profile/profile.png',
            'images/profile/profile1.png',
            'images/profile/profile2.png',
            'images/profile/profile3.png',
        ];

        foreach ($customPhotos as $photo) {
            $this->assertSame(
                1,
                $seededUsers->where('avatar_path', $photo)->count(),
                "Expected exactly 1 seeded user with {$photo}"
            );
        }

        $this->assertSame(26, $seededUsers->where('avatar_path', 'images/profile/default.png')->count());

        foreach ($seededUsers as $u) {
            $successCount = UserNumber::where('user_id', $u->id)->where('status', 'success')->count();
            $failedCount = UserNumber::where('user_id', $u->id)->where('status', 'failed')->count();
            $otpCount = UserOtp::where('user_id', $u->id)->count();

            $this->assertGreaterThanOrEqual(1, $successCount);
            $this->assertLessThan(30, $successCount);
            $this->assertGreaterThanOrEqual(2, $failedCount);
            $this->assertSame($successCount, $otpCount);
        }
    }

    public function test_admin_can_edit_user_otp_success_failed_pending_and_update_leaderboard(): void
    {
        $admin = User::factory()->create(['is_admin' => true, 'role' => 'admin']);
        $target = User::factory()->create(['name' => 'Target Member', 'role' => 'vvip', 'is_admin' => false]);

        $this->actingAs($admin)->patch("/users/{$target->id}", [
            'name' => 'Target Member',
            'username' => $target->username,
            'email' => $target->email,
            'role' => 'vvip',
            'duration' => 'unchanged',
            'total_otps' => 25,
            'total_success' => 25,
            'total_failed' => 5,
            'total_pending' => 2,
        ])->assertRedirect();

        $this->assertSame(25, UserOtp::where('user_id', $target->id)->count());
        $this->assertSame(25, UserNumber::where('user_id', $target->id)->where('status', 'success')->count());
        $this->assertSame(5, UserNumber::where('user_id', $target->id)->where('status', 'failed')->count());
        $this->assertSame(2, UserNumber::where('user_id', $target->id)->where('status', 'pending')->count());

        // Leaderboard counts all adjusted telemetry immediately
        $this->actingAs($target)
            ->getJson('/v3rnet/api/leaderboard?limit=5&period=all')
            ->assertOk()
            ->assertJsonPath('entries.0.id', $target->id)
            ->assertJsonPath('entries.0.total_hits', 25)
            ->assertJsonPath('entries.0.total_numbers', 32)
            ->assertJsonPath('entries.0.hit_rate', 78.1);

        // User's live GetNumber queue remains clean (no clutter from synthetic adjustments)
        $this->actingAs($target)
            ->getJson('/v3rnet/api/otps')
            ->assertOk()
            ->assertJsonCount(0, 'queue')
            ->assertJsonCount(0, 'otps');

        // Admin scales counts back down cleanly
        $this->actingAs($admin)->patch("/users/{$target->id}", [
            'name' => 'Target Member',
            'username' => $target->username,
            'email' => $target->email,
            'role' => 'vvip',
            'duration' => 'unchanged',
            'total_otps' => 10,
            'total_success' => 10,
            'total_failed' => 2,
            'total_pending' => 0,
        ])->assertRedirect();

        $this->assertSame(10, UserOtp::where('user_id', $target->id)->count());
        $this->assertSame(10, UserNumber::where('user_id', $target->id)->where('status', 'success')->count());
        $this->assertSame(2, UserNumber::where('user_id', $target->id)->where('status', 'failed')->count());
        $this->assertSame(0, UserNumber::where('user_id', $target->id)->where('status', 'pending')->count());
    }
}
