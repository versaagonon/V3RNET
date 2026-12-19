<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('user_access_devices')) {
            Schema::create('user_access_devices', function (Blueprint $table): void {
                $table->id();
                $table->foreignId('user_id')->constrained()->cascadeOnDelete();
                $table->string('fingerprint_hash', 64);
                $table->string('ip_address', 64)->index();
                $table->string('forwarded_chain', 512)->nullable();
                $table->string('country_code', 8)->nullable();
                $table->string('client_kind', 32)->index();
                $table->string('client_label', 180);
                $table->string('device_type', 24)->default('desktop');
                $table->string('browser_name', 64)->nullable();
                $table->string('os_name', 64)->nullable();
                $table->string('device_model', 80)->nullable();
                $table->text('user_agent')->nullable();
                $table->json('header_signals')->nullable();
                $table->boolean('is_automated')->default(false)->index();
                $table->boolean('is_proxy_forwarded')->default(false);
                $table->string('session_id_hash', 32)->nullable();
                $table->string('last_route', 180)->nullable();
                $table->string('last_method', 12)->nullable();
                $table->unsignedBigInteger('total_hits')->default(1);
                $table->unsignedBigInteger('api_hits')->default(0);
                $table->timestamp('first_seen_at')->nullable()->index();
                $table->timestamp('last_seen_at')->nullable()->index();
                $table->timestamps();

                $table->unique(['user_id', 'fingerprint_hash'], 'uad_user_fp_unique');
                $table->index(['user_id', 'last_seen_at'], 'uad_user_last_seen_idx');
            });
        }

        if (! Schema::hasTable('user_access_logs')) {
            Schema::create('user_access_logs', function (Blueprint $table): void {
                $table->id();
                $table->foreignId('user_id')->constrained()->cascadeOnDelete();
                $table->string('event_type', 40)->index();
                $table->string('severity', 16)->default('info')->index();
                $table->string('ip_address', 64)->index();
                $table->string('forwarded_chain', 512)->nullable();
                $table->string('country_code', 8)->nullable();
                $table->string('client_kind', 32)->index();
                $table->string('client_label', 180);
                $table->string('device_type', 24)->default('desktop');
                $table->string('method', 12)->default('GET');
                $table->string('path', 255);
                $table->string('route_name', 120)->nullable();
                $table->string('session_id_hash', 32)->nullable();
                $table->string('summary', 255);
                $table->text('user_agent')->nullable();
                $table->json('meta')->nullable();
                $table->timestamp('created_at')->useCurrent()->index();

                $table->index(['user_id', 'created_at'], 'ual_user_created_idx');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('user_access_logs');
        Schema::dropIfExists('user_access_devices');
    }
};
