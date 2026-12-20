<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('users') && ! Schema::hasColumn('users', 'agent_name')) {
            Schema::table('users', function (Blueprint $table) {
                $table->string('agent_name', 120)->nullable()->after('phone_number');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('users') && Schema::hasColumn('users', 'agent_name')) {
            Schema::table('users', function (Blueprint $table) {
                $table->dropColumn('agent_name');
            });
        }
    }
};
