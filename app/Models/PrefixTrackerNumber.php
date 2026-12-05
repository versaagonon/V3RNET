<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PrefixTrackerNumber extends Model
{
    protected $fillable = [
        'entry_id',
        'tracked_date',
        'service',
        'prefix_range',
        'raw_number',
        'leading_digits',
        'clean_digits',
        'extra_digits',
        'is_full_number',
        'country',
        'iso',
        'operator',
        'otp_code',
        'otp_preview',
        'hits_count',
        'first_detected_at',
        'last_detected_at',
    ];

    protected $casts = [
        'entry_id' => 'integer',
        'extra_digits' => 'integer',
        'is_full_number' => 'boolean',
        'hits_count' => 'integer',
    ];

    public function entry(): BelongsTo
    {
        return $this->belongsTo(PrefixTrackerEntry::class, 'entry_id');
    }
}
