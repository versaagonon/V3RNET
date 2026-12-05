<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class PrefixTrackerEntry extends Model
{
    protected $fillable = [
        'tracked_date',
        'service',
        'prefix_range',
        'digits_prefix',
        'country',
        'iso',
        'operator',
        'tag',
        'source',
        'api_hits',
        'broadcast_hits',
        'total_hits',
        'captured_numbers_count',
        'full_numbers_count',
        'sample_number',
        'sample_otp',
        'sample_otp_code',
        'is_currently_active',
        'first_detected_at',
        'last_detected_at',
        'last_seen_active_at',
    ];

    protected $casts = [
        'api_hits' => 'integer',
        'broadcast_hits' => 'integer',
        'total_hits' => 'integer',
        'captured_numbers_count' => 'integer',
        'full_numbers_count' => 'integer',
        'is_currently_active' => 'boolean',
    ];

    public function numbers(): HasMany
    {
        return $this->hasMany(PrefixTrackerNumber::class, 'entry_id')
            ->orderByDesc('last_detected_at');
    }
}
