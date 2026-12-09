<?php

namespace Tests\Feature;

use App\Models\PrefixTrackerEntry;
use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Services\PrefixTrackerService;
use App\Services\ZenexApiService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

class SecurityAndPrefixPerformanceTest extends TestCase
{
    use RefreshDatabase;

    public function test_range_input_rejects_malicious_characters_and_allows_valid_patterns(): void
    {
        $user = User::factory()->create(['is_admin' => false, 'role' => 'user']);

        $this->actingAs($user)
            ->postJson('/v3rnet/api/getnum', ['range' => '22507XXX; DROP TABLE users'])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['range']);

        $this->actingAs($user)
            ->postJson('/v3rnet/api/getnum', ['range' => '<script>alert(1)</script>'])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['range']);

        // Spaced phone number with leading + should pass validation (may fail upstream gateway in test env, not 422)
        $spacedResp = $this->actingAs($user)
            ->postJson('/v3rnet/api/getnum', ['range' => '+62 878 61022767']);
        $this->assertNotEquals(422, $spacedResp->getStatusCode());
    }

    public function test_avatar_upload_rejects_non_image_or_oversized_files(): void
    {
        $user = User::factory()->create(['is_admin' => false, 'role' => 'user']);

        $fakePhp = UploadedFile::fake()->create('shell.php', 10, 'application/x-php');
        $this->actingAs($user)
            ->post('/profile/avatar', ['avatar' => $fakePhp])
            ->assertSessionHasErrors(['avatar']);
    }

    public function test_user_model_prevents_mass_assignment_of_is_admin(): void
    {
        $user = new User([
            'name' => 'Test User',
            'email' => 'mass@v3rs.asia',
            'password' => 'secret123',
            'is_admin' => true,
        ]);

        $this->assertFalse((bool) $user->is_admin);
    }

    public function test_internal_prefix_performance_calculates_win_rate_and_avg_otp_seconds(): void
    {
        Cache::forget('v3rnet_prefix_perf_map_v1');

        $user = User::factory()->create(['is_admin' => true, 'role' => 'admin']);
        $baseTime = now()->subMinutes(10);

        // 2 success (10s and 20s -> avg 15s) + 1 failed => Win Rate = 67%
        $n1 = UserNumber::create([
            'user_id' => $user->id,
            'range_used' => '225015XXX',
            'number' => '22501555551',
            'full_number' => '+22501555551',
            'copy_value' => '22501555551',
            'country' => 'Ivory Coast',
            'operator' => 'Moov',
            'iso' => 'CI',
            'status' => 'success',
            'requested_at' => $baseTime,
        ]);
        UserOtp::create([
            'user_id' => $user->id,
            'user_number_id' => $n1->id,
            'nid' => 'nid-1',
            'dedup_key' => 'dk-1',
            'number' => '22501555551',
            'otp' => 'Code: 12345',
            'extracted_code' => '12345',
            'country' => 'Ivory Coast',
            'operator' => 'Moov',
            'otp_created_at' => $baseTime->copy()->addSeconds(10)->utc()->format('Y-m-d H:i:s'),
        ]);

        $n2 = UserNumber::create([
            'user_id' => $user->id,
            'range_used' => '225015XXX',
            'number' => '22501555552',
            'full_number' => '+22501555552',
            'copy_value' => '22501555552',
            'country' => 'Ivory Coast',
            'operator' => 'Moov',
            'iso' => 'CI',
            'status' => 'success',
            'requested_at' => $baseTime,
        ]);
        UserOtp::create([
            'user_id' => $user->id,
            'user_number_id' => $n2->id,
            'nid' => 'nid-2',
            'dedup_key' => 'dk-2',
            'number' => '22501555552',
            'otp' => 'Code: 67890',
            'extracted_code' => '67890',
            'country' => 'Ivory Coast',
            'operator' => 'Moov',
            'otp_created_at' => $baseTime->copy()->addSeconds(20)->utc()->format('Y-m-d H:i:s'),
        ]);

        UserNumber::create([
            'user_id' => $user->id,
            'range_used' => '225015XXX',
            'number' => '22501555553',
            'full_number' => '+22501555553',
            'copy_value' => '22501555553',
            'country' => 'Ivory Coast',
            'operator' => 'Moov',
            'iso' => 'CI',
            'status' => 'failed',
            'requested_at' => $baseTime,
        ]);

        /** @var ZenexApiService $zenex */
        $zenex = app(ZenexApiService::class);
        $perfMap = $zenex->getInternalPrefixPerformanceMap();
        $stat = $zenex->lookupPrefixPerformance($perfMap, '225015XXX', '225015');

        $this->assertNotNull($stat);
        $this->assertSame(67, $stat['win_rate']);
        $this->assertSame(15, $stat['avg_otp_seconds']);
        $this->assertSame(3, $stat['samples']);

        // Verify it surfaces in PrefixTrackerService daily snapshot
        $nowWib = now(PrefixTrackerService::TZ);
        PrefixTrackerEntry::create([
            'tracked_date' => $nowWib->format('Y-m-d'),
            'service' => 'WHATSAPP',
            'prefix_range' => '225015XXX',
            'digits_prefix' => '225015',
            'country' => 'Ivory Coast',
            'iso' => 'CI',
            'operator' => 'Moov',
            'tag' => 'General',
            'source' => 'both',
            'api_hits' => 10,
            'broadcast_hits' => 2,
            'total_hits' => 12,
            'first_detected_at' => $nowWib->format('Y-m-d H:i:s'),
            'last_detected_at' => $nowWib->format('Y-m-d H:i:s'),
        ]);

        $snapshot = app(PrefixTrackerService::class)->getDailySnapshot($nowWib->format('Y-m-d'));
        $this->assertSame(67, $snapshot['entries'][0]['win_rate']);
        $this->assertSame(15, $snapshot['entries'][0]['avg_otp_seconds']);
    }
}
