<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PrefixTrackerHourlyStat extends Model
{
    protected $fillable = [
        'tracked_date',
        'hour_wib',
        'service',
        'prefix_range',
        'digits_prefix',
        'country',
        'iso',
        'operator',
        'api_hits_delta',
        'otp_broadcast_hits',
        'unique_numbers_count',
        'slot_5m_mask',
        'sample_number',
        'sample_otp_code',
        'first_hit_at',
        'last_hit_at',
    ];

    protected $casts = [
        'hour_wib' => 'integer',
        'api_hits_delta' => 'integer',
        'otp_broadcast_hits' => 'integer',
        'unique_numbers_count' => 'integer',
        'slot_5m_mask' => 'integer',
    ];
}
