<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DailyArchiveAndSessionExpiryTest extends TestCase
{
    use RefreshDatabase;

    public function test_daily_archive_isolates_today_from_yesterday_and_exports_txt_format(): void
    {
        $user = User::factory()->create();
        $tz = 'Asia/Jakarta';
        $todayStr = Carbon::now($tz)->format('Y-m-d');
        $yesterdayStr = Carbon::now($tz)->subDay()->format('Y-m-d');
        $yesterdayUtc = Carbon::createFromFormat('Y-m-d', $yesterdayStr, $tz)->setTime(14, 30, 0)->utc();

        $oldNumber = UserNumber::create([
            'user_id' => $user->id,
            'range_used' => '62812XXX',
            'number' => '6281255512345',
            'full_number' => '+6281255512345',
            'copy_value' => '+6281255512345',
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'iso' => 'ID',
            'status' => 'success',
            'requested_at' => $yesterdayUtc,
        ]);

        UserOtp::create([
            'user_id' => $user->id,
            'user_number_id' => $oldNumber->id,
            'dedup_key' => 'test-old-1',
            'nid' => 'V3R_1',
            'number' => '6281255512345',
            'otp' => 'Your code is 849201',
            'extracted_code' => '849201',
            'country' => 'Indonesia',
            'operator' => 'Telkomsel',
            'otp_created_at' => $yesterdayUtc->format('Y-m-d H:i:s'),
        ]);

        // Today should be completely empty
        $todayResp = $this->actingAs($user)
            ->getJson(route('v3rnet.api.otps', ['date' => $todayStr, 'tz' => $tz]));
        $todayResp->assertOk()
            ->assertJsonPath('archive.is_today', true)
            ->assertJsonCount(0, 'queue');

        // Yesterday's archive should show the archived record
        $archResp = $this->actingAs($user)
            ->getJson(route('v3rnet.api.otps', ['date' => $yesterdayStr, 'tz' => $tz]));
        $archResp->assertOk()
            ->assertJsonPath('archive.is_today', false)
            ->assertJsonCount(1, 'queue');

        // Export .txt should format as "{nomor get number} | } {otp}"
        $exportResp = $this->actingAs($user)
            ->get(route('v3rnet.api.otps.export', ['date' => $yesterdayStr, 'tz' => $tz]));
        $exportResp->assertOk();
        $this->assertStringContainsString('text/plain', (string) $exportResp->headers->get('Content-Type'));
        $this->assertSame("+6281255512345 | } 849201\n", $exportResp->getContent());
    }

    public function test_login_session_expires_after_24_hours(): void
    {
        $this->assertSame(1440, (int) config('session.lifetime'));

        $user = User::factory()->create();

        // Active login within 24 hours succeeds
        $this->actingAs($user)
            ->withSession(['v3rnet_login_at' => now()->subHours(23)->timestamp])
            ->get(route('get-number'))
            ->assertOk();

        // Login older than 24 hours is rejected and logged out
        $expiredWeb = $this->actingAs($user)
            ->withSession(['v3rnet_login_at' => now()->subHours(25)->timestamp])
            ->get(route('get-number'));
        $expiredWeb->assertRedirect(route('login'));
        $this->assertGuest();

        $expiredApi = $this->actingAs($user)
            ->withSession(['v3rnet_login_at' => now()->subHours(25)->timestamp])
            ->getJson(route('v3rnet.api.otps'));
        $expiredApi->assertStatus(401);
    }
}
