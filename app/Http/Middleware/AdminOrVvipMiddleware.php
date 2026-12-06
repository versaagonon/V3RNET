<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;

class AdminOrVvipMiddleware
{
    /**
     * Allow access only to Admin or VVIP accounts.
     *
     * @param  \Closure(\Illuminate\Http\Request): (\Symfony\Component\HttpFoundation\Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        $isAllowed = $user && ($user->is_admin || strtolower(trim((string) $user->role)) === 'vvip');

        if (! $isAllowed) {
            Log::warning('Unauthorized admin/vvip route access attempt', [
                'user_id' => $user?->id,
                'role' => $user?->role,
                'ip' => $request->ip(),
                'method' => $request->method(),
                'path' => $request->path(),
            ]);
            abort(404);
        }

        return $next($request);
    }
}
