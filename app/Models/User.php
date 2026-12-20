<?php

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable;

    /**
     * The attributes that are mass assignable.
     *
     * @var list<string>
     */
    protected $fillable = [
        'name',
        'username',
        'email',
        'password',
        'phone_number',
        'agent_name',
        'avatar_path',
        'expired_at',
        'role',
        'timezone',
    ];

    /**
     * The attributes that should be hidden for serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'password',
        'remember_token',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'expired_at' => 'datetime',
            'banned_at' => 'datetime',
            'monitoring_whitelisted_at' => 'datetime',
            'is_admin' => 'boolean',
            'is_banned' => 'boolean',
            'is_monitoring_whitelisted' => 'boolean',
        ];
    }

    public function isBanned(): bool
    {
        return (bool) $this->is_banned;
    }

    public function isExpired(): bool
    {
        if (!$this->expired_at) return false;
        return now()->isAfter($this->expired_at);
    }

    protected $appends = ['avatar_url'];

    public function getAvatarUrlAttribute(): ?string
    {
        if (! $this->avatar_path) {
            return null;
        }

        return '/' . ltrim($this->avatar_path, '/');
    }

    public function numbers()
    {
        return $this->hasMany(UserNumber::class);
    }

    public function otps()
    {
        return $this->hasMany(UserOtp::class);
    }
}
