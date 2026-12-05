<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('user_numbers', function (Blueprint $table) {
            if (!Schema::hasColumn('user_numbers', 'is_cleared')) {
                $table->boolean('is_cleared')->default(false)->after('error_reason');
                $table->index(['user_id', 'is_cleared', 'requested_at']);
            }
        });
    }

    public function down(): void
    {
        Schema::table('user_numbers', function (Blueprint $table) {
            if (Schema::hasColumn('user_numbers', 'is_cleared')) {
                $table->dropIndex(['user_id', 'is_cleared', 'requested_at']);
                $table->dropColumn('is_cleared');
            }
        });
    }
};
