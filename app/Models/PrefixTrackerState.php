<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PrefixTrackerState extends Model
{
    protected $fillable = [
        'state_key',
        'last_synced_at',
        'cycle_count',
        'last_duration_ms',
        'active_ranges_ok',
        'global_broadcast_ok',
        'active_ranges_count',
        'broadcast_events_count',
        'last_new_prefixes',
        'last_new_numbers',
        'last_trigger',
        'last_message',
    ];

    protected $casts = [
        'cycle_count' => 'integer',
        'last_duration_ms' => 'integer',
        'active_ranges_ok' => 'boolean',
        'global_broadcast_ok' => 'boolean',
        'active_ranges_count' => 'integer',
        'broadcast_events_count' => 'integer',
        'last_new_prefixes' => 'integer',
        'last_new_numbers' => 'integer',
    ];
}
