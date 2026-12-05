<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('user_numbers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('range_used', 40);
            $table->string('number', 32)->index();
            $table->string('full_number', 36);
            $table->string('copy_value', 40);
            $table->string('country', 100)->default('Unknown');
            $table->string('operator', 100)->default('Unknown');
            $table->string('iso', 8)->nullable();
            $table->string('status', 16)->default('pending'); // pending | success | failed
            $table->text('error_reason')->nullable();
            $table->timestamp('requested_at')->useCurrent();
            $table->timestamps();

            $table->index(['user_id', 'status', 'requested_at']);
            $table->index(['number', 'requested_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('user_numbers');
    }
};
