<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('user_otps', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('user_number_id')->nullable()->constrained('user_numbers')->nullOnDelete();
            $table->string('nid', 100)->default('');
            $table->string('dedup_key', 191);
            $table->string('number', 32)->index();
            $table->text('otp');
            $table->string('extracted_code', 24)->nullable();
            $table->string('country', 100)->default('Unknown');
            $table->string('operator', 100)->default('Unknown');
            $table->string('otp_created_at', 32);
            $table->boolean('is_read')->default(false);
            $table->boolean('is_cleared')->default(false);
            $table->timestamps();

            $table->unique(['user_id', 'dedup_key']);
            $table->index(['user_id', 'is_cleared', 'otp_created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('user_otps');
    }
};
