<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('prefix_tracker_entries', function (Blueprint $table) {
            $table->id();
            $table->date('tracked_date')->index();
            $table->string('service', 50)->index();
            $table->string('prefix_range', 48);
            $table->string('digits_prefix', 24)->index();
            $table->string('country', 100)->default('International');
            $table->string('iso', 8)->default('UN');
            $table->string('operator', 100)->default('Mobile Carrier');
            $table->string('tag', 60)->default('General');
            $table->string('source', 24)->default('active-ranges');
            $table->unsignedInteger('api_hits')->default(0);
            $table->unsignedInteger('broadcast_hits')->default(0);
            $table->unsignedInteger('total_hits')->default(0);
            $table->unsignedInteger('captured_numbers_count')->default(0);
            $table->unsignedInteger('full_numbers_count')->default(0);
            $table->string('sample_number', 48)->nullable();
            $table->string('sample_otp', 255)->nullable();
            $table->string('sample_otp_code', 24)->nullable();
            $table->boolean('is_currently_active')->default(true);
            $table->dateTime('first_detected_at');
            $table->dateTime('last_detected_at');
            $table->dateTime('last_seen_active_at')->nullable();
            $table->timestamps();

            $table->unique(['tracked_date', 'service', 'prefix_range'], 'uniq_pt_date_svc_range');
            $table->index(['tracked_date', 'total_hits'], 'idx_pt_date_hits');
            $table->index(['tracked_date', 'last_detected_at'], 'idx_pt_date_last');
        });

        Schema::create('prefix_tracker_numbers', function (Blueprint $table) {
            $table->id();
            $table->foreignId('entry_id')
                ->constrained('prefix_tracker_entries')
                ->cascadeOnDelete();
            $table->date('tracked_date')->index();
            $table->string('service', 50)->index();
            $table->string('prefix_range', 48);
            $table->string('raw_number', 48);
            $table->string('leading_digits', 32)->default('');
            $table->string('clean_digits', 32)->default('');
            $table->unsignedTinyInteger('extra_digits')->default(0);
            $table->boolean('is_full_number')->default(false);
            $table->string('country', 100)->default('International');
            $table->string('iso', 8)->default('UN');
            $table->string('operator', 100)->default('Mobile Carrier');
            $table->string('otp_code', 24)->nullable();
            $table->string('otp_preview', 255)->nullable();
            $table->unsignedInteger('hits_count')->default(1);
            $table->dateTime('first_detected_at');
            $table->dateTime('last_detected_at');
            $table->timestamps();

            $table->unique(['tracked_date', 'service', 'raw_number'], 'uniq_ptn_date_svc_num');
            $table->index(['entry_id', 'last_detected_at'], 'idx_ptn_entry_last');
            $table->index(['tracked_date', 'is_full_number', 'last_detected_at'], 'idx_ptn_date_full_last');
        });

        Schema::create('prefix_tracker_states', function (Blueprint $table) {
            $table->id();
            $table->string('state_key', 32)->unique();
            $table->dateTime('last_synced_at')->nullable();
            $table->unsignedBigInteger('cycle_count')->default(0);
            $table->unsignedInteger('last_duration_ms')->default(0);
            $table->boolean('active_ranges_ok')->default(false);
            $table->boolean('global_broadcast_ok')->default(false);
            $table->unsignedInteger('active_ranges_count')->default(0);
            $table->unsignedInteger('broadcast_events_count')->default(0);
            $table->unsignedInteger('last_new_prefixes')->default(0);
            $table->unsignedInteger('last_new_numbers')->default(0);
            $table->string('last_trigger', 32)->default('init');
            $table->string('last_message', 255)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('prefix_tracker_states');
        Schema::dropIfExists('prefix_tracker_numbers');
        Schema::dropIfExists('prefix_tracker_entries');
    }
};
