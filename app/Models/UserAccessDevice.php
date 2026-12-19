<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class UserAccessDevice extends Model
{
    protected $fillable = [
        'user_id',
        'fingerprint_hash',
        'ip_address',
        'forwarded_chain',
        'country_code',
        'client_kind',
        'client_label',
        'device_type',
        'browser_name',
        'os_name',
        'device_model',
        'user_agent',
        'header_signals',
        'is_automated',
        'is_proxy_forwarded',
        'session_id_hash',
        'last_route',
        'last_method',
        'total_hits',
        'api_hits',
        'first_seen_at',
        'last_seen_at',
    ];

    protected function casts(): array
    {
        return [
            'header_signals' => 'array',
            'is_automated' => 'boolean',
            'is_proxy_forwarded' => 'boolean',
            'total_hits' => 'integer',
            'api_hits' => 'integer',
            'first_seen_at' => 'datetime',
            'last_seen_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
