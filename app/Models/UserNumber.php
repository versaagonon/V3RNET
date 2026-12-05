<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class UserNumber extends Model
{
    protected $fillable = [
        'user_id',
        'range_used',
        'number',
        'full_number',
        'copy_value',
        'country',
        'operator',
        'iso',
        'status',
        'error_reason',
        'is_cleared',
        'requested_at',
    ];

    protected function casts(): array
    {
        return [
            'is_cleared' => 'boolean',
            'requested_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function otps(): HasMany
    {
        return $this->hasMany(UserOtp::class)->where('is_cleared', false)->orderByDesc('otp_created_at');
    }
}
