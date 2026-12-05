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
        User::updateOrCreate(
            ['email' => 'admin@v3rnet.io'],
            [
                'name' => 'V3RNET ADMIN',
                'password' => Hash::make('v3rnetxversaa'),
                'phone_number' => '628123456789',
                'is_admin' => true,
                'email_verified_at' => now(),
                'expired_at' => null,
            ]
        );
    }
}
