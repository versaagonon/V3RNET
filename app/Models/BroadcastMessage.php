<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class BroadcastMessage extends Model
{
    protected $fillable = [
        'sender_id',
        'title',
        'body',
        'category',
        'target_audience',
        'is_pinned',
    ];

    protected function casts(): array
    {
        return [
            'is_pinned' => 'boolean',
        ];
    }

    public function sender(): BelongsTo
    {
        return $this->belongsTo(User::class, 'sender_id');
    }

    public function reads(): HasMany
    {
        return $this->hasMany(BroadcastMessageRead::class, 'broadcast_message_id');
    }

    public function scopeVisibleTo(Builder $query, User $user): Builder
    {
        if ($user->is_admin) {
            return $query;
        }

        $audiences = ['all'];
        if ($user->role === 'vvip') {
            $audiences[] = 'vvip';
        } else {
            $audiences[] = 'user';
        }

        return $query->whereIn('target_audience', $audiences);
    }
}
