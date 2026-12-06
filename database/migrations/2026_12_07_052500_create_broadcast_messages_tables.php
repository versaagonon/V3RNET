<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('broadcast_messages')) {
            Schema::create('broadcast_messages', function (Blueprint $table) {
                $table->id();
                $table->foreignId('sender_id')->nullable()->constrained('users')->nullOnDelete();
                $table->string('title', 160);
                $table->text('body');
                $table->string('category', 32)->default('info');
                $table->string('target_audience', 32)->default('all');
                $table->boolean('is_pinned')->default(false);
                $table->timestamps();

                $table->index(['target_audience', 'is_pinned', 'created_at']);
            });
        }

        if (! Schema::hasTable('broadcast_message_reads')) {
            Schema::create('broadcast_message_reads', function (Blueprint $table) {
                $table->id();
                $table->foreignId('broadcast_message_id')->constrained('broadcast_messages')->cascadeOnDelete();
                $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
                $table->timestamp('read_at')->useCurrent();

                $table->unique(['broadcast_message_id', 'user_id']);
                $table->index(['user_id', 'read_at']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('broadcast_message_reads');
        Schema::dropIfExists('broadcast_messages');
    }
};
