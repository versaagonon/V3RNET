<?php

namespace Database\Seeders;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use Carbon\Carbon;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

class LeaderboardSeeder extends Seeder
{
    public function run(): void
    {
        // Strictly 4 users get the custom profile photos; remaining 26 get default.png.
        $customPhotos = [
            'images/profile/profile.png',
            'images/profile/profile1.png',
            'images/profile/profile2.png',
            'images/profile/profile3.png',
        ];

        $roster = [
            ['name' => 'Raka Pratama', 'username' => 'raka_v3r', 'role' => 'vvip'],
            ['name' => 'Nadia Kusuma', 'username' => 'nadia_ks', 'role' => 'vvip'],
            ['name' => 'Dimas Wijaya', 'username' => 'dimas_wjy', 'role' => 'vvip'],
            ['name' => 'Kenzo Putra', 'username' => 'kenzo_pt', 'role' => 'vvip'],
            ['name' => 'Alvaro Mahendra', 'username' => 'alvaro_mh', 'role' => 'vvip'],
            ['name' => 'Salsa Putri', 'username' => 'salsa_ptr', 'role' => 'user'],
            ['name' => 'Bima Santoso', 'username' => 'bima_snt', 'role' => 'vvip'],
            ['name' => 'Farhan Hidayat', 'username' => 'farhan_hd', 'role' => 'user'],
            ['name' => 'Vina Oktaviani', 'username' => 'vina_okt', 'role' => 'vvip'],
            ['name' => 'Reza Fauzan', 'username' => 'reza_fzn', 'role' => 'user'],
            ['name' => 'Tiara Ramadhani', 'username' => 'tiara_rmd', 'role' => 'user'],
            ['name' => 'Gilang Permana', 'username' => 'gilang_pm', 'role' => 'vvip'],
            ['name' => 'Fajar Nugroho', 'username' => 'fajar_ngr', 'role' => 'user'],
            ['name' => 'Citra Lestari', 'username' => 'citra_lst', 'role' => 'user'],
            ['name' => 'Bagas Aditya', 'username' => 'bagas_adt', 'role' => 'vvip'],
            ['name' => 'Keyla Azzahra', 'username' => 'keyla_az', 'role' => 'user'],
            ['name' => 'Hendra Gunawan', 'username' => 'hendra_gn', 'role' => 'user'],
            ['name' => 'Dewi Anggraini', 'username' => 'dewi_ang', 'role' => 'vvip'],
            ['name' => 'Ilham Saputra', 'username' => 'ilham_spt', 'role' => 'user'],
            ['name' => 'Mikael Tan', 'username' => 'mikael_tn', 'role' => 'user'],
            ['name' => 'Zahra Salsabila', 'username' => 'zahra_sls', 'role' => 'user'],
            ['name' => 'Yuda Kurniawan', 'username' => 'yuda_krn', 'role' => 'vvip'],
            ['name' => 'Reno Darmawan', 'username' => 'reno_drm', 'role' => 'user'],
            ['name' => 'Ayu Wulandari', 'username' => 'ayu_wln', 'role' => 'user'],
            ['name' => 'Arif Rahman', 'username' => 'arif_rhm', 'role' => 'user'],
            ['name' => 'Surya Atmaja', 'username' => 'surya_atm', 'role' => 'user'],
            ['name' => 'Bella Puspita', 'username' => 'bella_psp', 'role' => 'user'],
            ['name' => 'Daffa Ramadhan', 'username' => 'daffa_rmd', 'role' => 'user'],
            ['name' => 'Naufal Hakim', 'username' => 'naufal_hk', 'role' => 'user'],
            ['name' => 'Tegar Prakoso', 'username' => 'tegar_prk', 'role' => 'user'],
        ];

        // Shuffled organic success counts (all strictly < 30: e.g. 27, 24, 21, ..., 1)
        $successCounts = [
            27, 24, 21, 19, 17, 15, 14, 13, 11, 10,
            9, 9, 8, 7, 7, 6, 5, 5, 4, 4,
            3, 3, 2, 2, 2, 1, 1, 1, 1, 1,
        ];
        shuffle($successCounts);

        // Assign the 4 custom photos to 4 random slots, default.png to all other 26
        $photoSlots = array_merge($customPhotos, array_fill(0, count($roster) - count($customPhotos), 'images/profile/default.png'));
        shuffle($photoSlots);

        $routes = [
            ['country' => 'Lesotho', 'operator' => 'ECONET', 'iso' => 'LS', 'prefix' => '266686'],
            ['country' => 'Zimbabwe', 'operator' => 'Econet', 'iso' => 'ZW', 'prefix' => '263777'],
            ['country' => 'Mali', 'operator' => 'Orange / Malitel', 'iso' => 'ML', 'prefix' => '223966'],
            ['country' => 'Ivory Coast', 'operator' => 'Orange', 'iso' => 'CI', 'prefix' => '225070'],
            ['country' => 'Oman', 'operator' => 'Omantel', 'iso' => 'OM', 'prefix' => '968996'],
            ['country' => 'Indonesia', 'operator' => 'Telkomsel', 'iso' => 'ID', 'prefix' => '628123'],
            ['country' => 'United Kingdom', 'operator' => 'EE / O2', 'iso' => 'GB', 'prefix' => '447384'],
        ];

        $otpTemplates = [
            'Login code: %s. Do not give this code to anyone, even if they say they are from Telegram!',
            'Your WhatsApp code: %s. You can also tap on this link to verify your account.',
            'G-%s is your Google verification code.',
            '%s is your Instagram code. Don\'t share it.',
        ];

        $now = Carbon::now('UTC');
        $passwordHash = Hash::make('V3rnetMember#2026');

        foreach ($roster as $idx => $meta) {
            $user = User::updateOrCreate(
                ['username' => $meta['username']],
                [
                    'name' => $meta['name'],
                    'email' => $meta['username'] . '@v3rnet.seed.local',
                    'password' => $passwordHash,
                    'email_verified_at' => $now,
                    'avatar_path' => $photoSlots[$idx],
                    'is_admin' => false,
                    'role' => $meta['role'],
                    'expired_at' => $now->copy()->addDays(random_int(30, 90)),
                ]
            );

            // Idempotent cleanup of previously seeded telemetry for this user
            UserOtp::where('user_id', $user->id)
                ->where('dedup_key', 'like', 'seed-lb-%')
                ->delete();
            UserNumber::where('user_id', $user->id)
                ->where(function ($q) {
                    $q->where('error_reason', 'OTP Timeout (>20m)')
                        ->orWhere('range_used', 'like', '%XXX');
                })
                ->delete();

            $successCount = $successCounts[$idx];
            $failedCount = random_int(2, 18);
            $pendingCount = random_int(0, 2);

            for ($s = 0; $s < $successCount; $s++) {
                $route = $routes[array_rand($routes)];
                $tail = str_pad((string) random_int(10000, 99999), 5, '0', STR_PAD_LEFT);
                $digits = $route['prefix'] . $tail;

                // Spread timestamps naturally across today, last 7d, and last 25d
                $bucket = $s % 3;
                $at = match ($bucket) {
                    0 => $now->copy()->subMinutes(random_int(5, 360)),
                    1 => $now->copy()->subDays(random_int(1, 6))->subMinutes(random_int(0, 720)),
                    default => $now->copy()->subDays(random_int(7, 25))->subMinutes(random_int(0, 720)),
                };

                $numRow = UserNumber::create([
                    'user_id' => $user->id,
                    'range_used' => $route['prefix'] . 'XXX',
                    'number' => $digits,
                    'full_number' => '+' . $digits,
                    'copy_value' => $digits,
                    'country' => $route['country'],
                    'operator' => $route['operator'],
                    'iso' => $route['iso'],
                    'status' => 'success',
                    'requested_at' => $at,
                ]);
                $numRow->timestamps = false;
                $numRow->forceFill(['created_at' => $at, 'updated_at' => $at])->save();

                $code = (string) random_int(10000, 999999);
                $template = $otpTemplates[array_rand($otpTemplates)];

                $otpRow = UserOtp::create([
                    'user_id' => $user->id,
                    'user_number_id' => $numRow->id,
                    'nid' => 'seed-' . $user->id . '-' . $s,
                    'dedup_key' => 'seed-lb-' . $user->id . '-' . $s,
                    'number' => $digits,
                    'otp' => sprintf($template, $code),
                    'extracted_code' => $code,
                    'country' => $route['country'],
                    'operator' => $route['operator'],
                    'otp_created_at' => $at->format('Y-m-d H:i:s'),
                    'is_read' => true,
                    'is_cleared' => false,
                ]);
                $otpRow->timestamps = false;
                $otpRow->forceFill(['created_at' => $at, 'updated_at' => $at])->save();
            }

            for ($f = 0; $f < $failedCount; $f++) {
                $route = $routes[array_rand($routes)];
                $tail = str_pad((string) random_int(10000, 99999), 5, '0', STR_PAD_LEFT);
                $digits = $route['prefix'] . $tail;
                $at = $now->copy()->subDays(random_int(0, 20))->subMinutes(random_int(1, 600));

                $failRow = UserNumber::create([
                    'user_id' => $user->id,
                    'range_used' => $route['prefix'] . 'XXX',
                    'number' => $digits,
                    'full_number' => '+' . $digits,
                    'copy_value' => $digits,
                    'country' => $route['country'],
                    'operator' => $route['operator'],
                    'iso' => $route['iso'],
                    'status' => 'failed',
                    'error_reason' => 'OTP Timeout (>20m)',
                    'requested_at' => $at,
                ]);
                $failRow->timestamps = false;
                $failRow->forceFill(['created_at' => $at, 'updated_at' => $at])->save();
            }

            for ($p = 0; $p < $pendingCount; $p++) {
                $route = $routes[array_rand($routes)];
                $tail = str_pad((string) random_int(10000, 99999), 5, '0', STR_PAD_LEFT);
                $digits = $route['prefix'] . $tail;
                $at = $now->copy()->subMinutes(random_int(1, 15));

                $pendRow = UserNumber::create([
                    'user_id' => $user->id,
                    'range_used' => $route['prefix'] . 'XXX',
                    'number' => $digits,
                    'full_number' => '+' . $digits,
                    'copy_value' => $digits,
                    'country' => $route['country'],
                    'operator' => $route['operator'],
                    'iso' => $route['iso'],
                    'status' => 'pending',
                    'requested_at' => $at,
                ]);
                $pendRow->timestamps = false;
                $pendRow->forceFill(['created_at' => $at, 'updated_at' => $at])->save();
            }
        }
    }
}
