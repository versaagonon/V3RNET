<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('gacha_number_probes')) {
            return;
        }

        Schema::create('gacha_number_probes', function (Blueprint $table) {
            $table->id();
            $table->string('number_digits', 24)->unique();
            $table->unsignedInteger('attempts_count')->default(1);
            $table->string('last_result', 32)->default('invalid');
            $table->string('last_message', 190)->nullable();
            $table->unsignedBigInteger('last_user_id')->nullable()->index();
            $table->timestamp('first_tried_at')->nullable();
            $table->timestamp('last_tried_at')->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('gacha_number_probes');
    }
};
