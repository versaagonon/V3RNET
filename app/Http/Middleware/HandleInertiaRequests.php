<?php

namespace App\Http\Middleware;

use App\Http\Controllers\BroadcastMessageController;
use Illuminate\Http\Request;
use Inertia\Middleware;

class HandleInertiaRequests extends Middleware
{
    /**
     * The root template that is loaded on the first page visit.
     *
     * @var string
     */
    protected $rootView = 'app';

    /**
     * Determine the current asset version.
     */
    public function version(Request $request): ?string
    {
        return parent::version($request);
    }

    /**
     * Define the props that are shared by default.
     *
     * @return array<string, mixed>
     */
    public function share(Request $request): array
    {
        $user = $request->user();

        return [
            ...parent::share($request),
            'auth' => [
                'user' => $user ? [
                    'id' => $user->id,
                    'name' => $user->name,
                    'username' => $user->username,
                    'email' => $user->email,
                    'phone_number' => $user->phone_number,
                    'avatar_url' => $user->avatar_url,
                    'is_admin' => (bool) $user->is_admin,
                    'role' => $user->is_admin ? 'admin' : ($user->role ?: 'user'),
                    'expired_at' => $user->expired_at?->toIso8601String(),
                ] : null,
            ],
            'notifications' => fn () => BroadcastMessageController::buildPayloadForUser($user),
        ];
    }
}
