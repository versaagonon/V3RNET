<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class UserOtp extends Model
{
    protected $fillable = [
        'user_id',
        'user_number_id',
        'nid',
        'dedup_key',
        'number',
        'otp',
        'extracted_code',
        'country',
        'operator',
        'otp_created_at',
        'is_read',
        'is_cleared',
    ];

    protected function casts(): array
    {
        return [
            'is_read' => 'boolean',
            'is_cleared' => 'boolean',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function userNumber(): BelongsTo
    {
        return $this->belongsTo(UserNumber::class);
    }
}
