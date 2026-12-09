<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class CheckAccountExpiry
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->user() && $request->user()->isBanned()) {
            $reason = $request->user()->ban_reason ?: 'Akun Anda telah dibanned oleh Administrator.';
            $bannedAt = $request->user()->banned_at?->toIso8601String();

            auth()->logout();
            if ($request->hasSession()) {
                $request->session()->invalidate();
                $request->session()->regenerateToken();
            }

            if ($request->expectsJson() || $request->is('v3rnet/api/*')) {
                return response()->json([
                    'ok' => false,
                    'banned' => true,
                    'ban_reason' => $reason,
                    'banned_at' => $bannedAt,
                    'message' => 'Akun Anda telah dibanned: ' . $reason,
                ], 403);
            }

            return redirect()->route('login')->with('banned_notice', [
                'reason' => $reason,
                'banned_at' => $bannedAt,
            ]);
        }

        if ($request->user() && $request->hasSession()) {
            $loginAt = $request->session()->get('v3rnet_login_at');
            if ($loginAt === null) {
                $request->session()->put('v3rnet_login_at', now()->timestamp);
            } elseif ((now()->timestamp - (int) $loginAt) >= 86400) {
                auth()->logout();
                $request->session()->invalidate();
                $request->session()->regenerateToken();

                if ($request->expectsJson() || $request->is('v3rnet/api/*')) {
                    return response()->json([
                        'ok' => false,
                        'message' => 'Login session expired after 24 hours. Please sign in again.',
                    ], 401);
                }

                return redirect()->route('login')->with('status', 'Sesi login telah kedaluwarsa (24 jam). Silakan login kembali.');
            }
        }

        if ($request->user() && $request->user()->isExpired()) {
            auth()->logout();
            if ($request->hasSession()) {
                $request->session()->invalidate();
                $request->session()->regenerateToken();
            }

            if ($request->expectsJson() || $request->is('v3rnet/api/*')) {
                return response()->json([
                    'ok' => false,
                    'message' => 'Account subscription expired.',
                ], 403);
            }

            return redirect()->route('login')->with('error', 'MAAF TUAN, MASA BERLAKU AKUN ANDA TELAH HABIS. SILAKAN HUBUNGI ADMIN!');
        }

        return $next($request);
    }
}
