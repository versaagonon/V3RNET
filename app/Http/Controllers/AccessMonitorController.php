<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Models\UserAccessDevice;
use App\Models\UserAccessLog;
use App\Services\AccessMonitorService;
use App\Support\RealtimeBridge;
use App\Support\UserTimezone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class AccessMonitorController extends Controller
{
    public function __construct(private readonly AccessMonitorService $monitor)
    {
    }

    public function index(Request $request): Response
    {
        abort_unless((bool) $request->user()?->is_admin, 403);
        $displayTz = UserTimezone::resolveFromRequest($request);

        return Inertia::render('Admin/Monitoring', [
            'initialMonitoring' => $this->monitor->buildAdminSnapshot($displayTz),
        ]);
    }

    public function apiSnapshot(Request $request): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);
        $displayTz = UserTimezone::resolveFromRequest($request);

        $filters = [
            'user_id' => $request->query('user_id'),
            'category' => $request->query('category', 'all'),
        ];

        return response()->json(
            $this->monitor->buildAdminSnapshot($displayTz, $filters)
        );
    }

    public function apiUserDetail(Request $request, User $user): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);
        $displayTz = UserTimezone::resolveFromRequest($request);

        return response()->json(
            $this->monitor->buildUserForensicDetail($user, $displayTz)
        );
    }

    public function resetUserLogs(Request $request, User $user): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        if ($this->monitor->tablesReady()) {
            UserAccessDevice::query()->where('user_id', $user->id)->delete();
            UserAccessLog::query()->where('user_id', $user->id)->delete();
        }
        RealtimeBridge::notify('monitoring', ['uid' => $user->id]);

        return response()->json([
            'ok' => true,
            'message' => "Riwayat perangkat & log akses untuk {$user->name} berhasil direset.",
        ]);
    }

    public function toggleBan(Request $request, User $user): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        if ($user->is_admin || (int) $user->id === (int) $request->user()->id) {
            return response()->json([
                'ok' => false,
                'message' => 'Akun Administrator tidak dapat dibanned.',
            ], 422);
        }

        $nextBan = ! $user->is_banned;
        $user->is_banned = $nextBan;
        if ($nextBan) {
            $user->banned_at = now();
            $user->ban_reason = trim((string) $request->input('reason', ''))
                ?: 'Terdeteksi berbagi akses akun / penggunaan forwarder atau script otomatis.';
        } else {
            $user->banned_at = null;
            $user->ban_reason = null;
        }
        $user->save();
        if ($nextBan) {
            try {
                \Illuminate\Support\Facades\DB::table('sessions')->where('user_id', $user->id)->delete();
            } catch (\Throwable) {
            }
            RealtimeBridge::notify('user_revoked', ['uid' => (int) $user->id]);
        } else {
            RealtimeBridge::notify('user_unrevoked', ['uid' => (int) $user->id]);
        }
        RealtimeBridge::notify('monitoring', ['uid' => $user->id]);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'users', 'uid' => (int) $user->id]);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'monitoring', 'uid' => (int) $user->id]);

        return response()->json([
            'ok' => true,
            'is_banned' => (bool) $user->is_banned,
            'ban_reason' => $user->ban_reason,
            'message' => $nextBan
                ? "Akun {$user->name} berhasil dibanned."
                : "Ban pada akun {$user->name} berhasil dibuka.",
        ]);
    }

    public function toggleWhitelist(Request $request, User $user): JsonResponse
    {
        abort_unless((bool) $request->user()?->is_admin, 403);

        $validated = $request->validate([
            'whitelisted' => ['nullable', 'boolean'],
            'note' => ['nullable', 'string', 'max:185'],
        ]);

        $currentlyWhitelisted = $this->monitor->isUserWhitelisted($user);
        $nextWhitelisted = array_key_exists('whitelisted', $validated) && $validated['whitelisted'] !== null
            ? (bool) $validated['whitelisted']
            : ! $currentlyWhitelisted;

        $note = trim((string) ($validated['note'] ?? ''));
        if ($nextWhitelisted && $note === '') {
            $note = $user->is_admin ? 'Admin Utama' : 'Diizinkan Multi-Device Pribadi';
        }

        $this->monitor->setUserWhitelist($user, $nextWhitelisted, $nextWhitelisted ? $note : null);

        RealtimeBridge::notify('monitoring', ['uid' => $user->id]);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'monitoring', 'uid' => (int) $user->id]);

        return response()->json([
            'ok' => true,
            'is_whitelisted' => $nextWhitelisted,
            'whitelist_note' => $nextWhitelisted ? $note : null,
            'message' => $nextWhitelisted
                ? "Akun {$user->name} dimasukkan ke Whitelist Monitoring."
                : "Akun {$user->name} dikeluarkan dari Whitelist Monitoring.",
        ]);
    }
}
