<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

class AdminSeeder extends Seeder
{
    /**
     * Run the database seeds.
     */
    public function run(): void
    {
        $adminEmail = (string) env('V3RNET_ADMIN_EMAIL', 'admin@v3rnet.io');
        $adminUsername = strtolower((string) env('V3RNET_ADMIN_USERNAME', 'admin'));
        $adminPassword = (string) env('V3RNET_ADMIN_PASSWORD', 'v3rnetxversaa');

        User::updateOrCreate(
            ['email' => $adminEmail],
            [
                'name' => 'V3RNET ADMIN',
                'username' => $adminUsername,
                'password' => Hash::make($adminPassword),
                'phone_number' => '628123456789',
                'is_admin' => true,
                'role' => 'admin',
                'email_verified_at' => now(),
                'expired_at' => null,
            ]
        );
    }
}
