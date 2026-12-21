<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Support\RealtimeBridge;
use App\Support\SiteSettings;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;

class UserController extends Controller
{
    private static function hasAgentColumn(): bool
    {
        try {
            return (bool) Cache::remember('v3r_users_agent_col_v1', 30, static function (): bool {
                return Schema::hasTable('users') && Schema::hasColumn('users', 'agent_name');
            });
        } catch (\Throwable) {
            return false;
        }
    }

    public static function buildAdminUsersPayload(int $excludeUserId): array
    {
        $websiteUsersQuery = User::where('is_admin', false);

        $totalUsers = (clone $websiteUsersQuery)->count();
        $activeUsers = (clone $websiteUsersQuery)
            ->where('is_banned', false)
            ->where(function ($q) {
                $q->whereNull('expired_at')->orWhere('expired_at', '>', now());
            })
            ->count();

        $totalRequests = UserNumber::count();
        $totalSuccess = UserNumber::where('status', 'success')->count();
        $totalOtps = UserOtp::count();

        $todayStartUtc = now('Asia/Jakarta')->startOfDay()->utc();
        $todayStartStr = $todayStartUtc->format('Y-m-d H:i:s');
        $todayRequests = UserNumber::where('requested_at', '>=', $todayStartUtc)->count();
        $todaySuccess = UserNumber::where('status', 'success')
            ->where('requested_at', '>=', $todayStartUtc)
            ->count();
        $todayOtps = UserOtp::where(function ($q) use ($todayStartUtc, $todayStartStr) {
            $q->where('otp_created_at', '>=', $todayStartStr)
                ->orWhere('created_at', '>=', $todayStartUtc);
        })->count();

        $selectCols = ['id', 'name', 'username', 'email', 'phone_number', 'avatar_path', 'is_admin', 'role', 'expired_at', 'is_banned', 'banned_at', 'ban_reason', 'created_at'];
        if (self::hasAgentColumn()) {
            $selectCols[] = 'agent_name';
        }

        $users = User::where('id', '!=', $excludeUserId)
            ->select($selectCols)
            ->withCount([
                'numbers as total_requests_count',
                'numbers as total_success_count' => static fn ($q) => $q->where('status', 'success'),
                'numbers as total_failed_count' => static fn ($q) => $q->where('status', 'failed'),
                'numbers as total_pending_count' => static fn ($q) => $q->where('status', 'pending'),
                'otps as total_otps_count',
            ])
            ->withMax('numbers', 'requested_at')
            ->latest('id')
            ->get();

        return [
            'users' => $users,
            'stats' => [
                'total_users' => $totalUsers,
                'active_users' => $activeUsers,
                'total_requests' => $totalRequests,
                'total_success' => $totalSuccess,
                'total_otps' => $totalOtps,
                'today_requests' => $todayRequests,
                'today_success' => $todaySuccess,
                'today_otps' => $todayOtps,
            ],
        ];
    }

    public function index()
    {
        return Inertia::render('Users/Index', self::buildAdminUsersPayload((int) auth()->id()));
    }

    public function store(Request $request)
    {
        $normalizedUsername = $this->normalizeUsername($request->input('username'));
        $request->merge(['username' => $normalizedUsername]);

        $request->validate([
            'name' => 'required|string|max:255',
            'username' => ['nullable', 'string', 'min:3', 'max:32', 'regex:/^[a-z0-9_.-]+$/', 'unique:users,username'],
            'email' => 'required|string|lowercase|email|max:255|unique:users,email',
            'phone_number' => ['nullable', 'string', 'max:20', 'regex:/^[0-9+\-\s()]{5,20}$/'],
            'agent_name' => ['nullable', 'string', 'max:120'],
            'password' => ['required', 'string', Password::defaults()],
            'duration' => 'required|string|in:7days,1month,3months,1year,permanent',
            'role' => 'nullable|string|in:user,vvip',
        ]);

        $expiry = $this->calculateExpiry($request->duration);
        $role = $request->input('role') === 'vvip' ? 'vvip' : 'user';
        $agentName = trim((string) $request->input('agent_name', '')) ?: null;

        $attrs = [
            'name' => $request->name,
            'username' => $normalizedUsername,
            'email' => $request->email,
            'phone_number' => $request->phone_number,
            'avatar_path' => 'images/profile/default.png',
            'password' => Hash::make($request->password),
            'expired_at' => $expiry,
            'role' => $role,
        ];
        if (self::hasAgentColumn()) {
            $attrs['agent_name'] = $agentName;
        }

        $user = new User($attrs);
        $user->is_admin = false;
        $user->save();
        RealtimeBridge::notify('nav_refresh', ['scope' => 'users']);

        return redirect()->back()->with('success', 'User created successfully');
    }

    public function update(Request $request, User $user)
    {
        if ($user->is_admin) {
            abort(403, 'Protected admin account cannot be modified here.');
        }

        $normalizedUsername = $this->normalizeUsername($request->input('username'));
        $request->merge(['username' => $normalizedUsername]);

        $request->validate([
            'name' => 'required|string|max:255',
            'username' => [
                'nullable',
                'string',
                'min:3',
                'max:32',
                'regex:/^[a-z0-9_.-]+$/',
                Rule::unique('users', 'username')->ignore($user->id),
            ],
            'email' => 'required|string|lowercase|email|max:255|unique:users,email,' . $user->id,
            'phone_number' => ['nullable', 'string', 'max:20', 'regex:/^[0-9+\-\s()]{5,20}$/'],
            'agent_name' => ['nullable', 'string', 'max:120'],
            'password' => ['nullable', 'string', Password::defaults()],
            'duration' => 'nullable|string|in:7days,1month,3months,1year,permanent,unchanged,banned',
            'ban_reason' => 'nullable|string|max:500',
            'role' => 'nullable|string|in:user,vvip',
            'total_otps' => ['nullable', 'integer', 'min:0', 'max:5000'],
            'total_success' => ['nullable', 'integer', 'min:0', 'max:5000'],
            'total_failed' => ['nullable', 'integer', 'min:0', 'max:5000'],
            'total_pending' => ['nullable', 'integer', 'min:0', 'max:5000'],
        ]);

        $user->name = $request->name;
        $user->username = $normalizedUsername;
        $user->email = $request->email;
        $user->phone_number = $request->phone_number;
        if (self::hasAgentColumn() && $request->exists('agent_name')) {
            $user->agent_name = trim((string) $request->input('agent_name', '')) ?: null;
        }
        if ($request->filled('role')) {
            $user->role = $request->input('role') === 'vvip' ? 'vvip' : 'user';
        }

        $shouldRevokeSessions = false;
        if ($request->filled('password')) {
            $user->password = Hash::make($request->password);
            $shouldRevokeSessions = true;
        }

        if ($request->duration === 'banned') {
            $user->is_banned = true;
            $user->banned_at = $user->banned_at ?: now();
            $user->ban_reason = trim((string) $request->input('ban_reason', '')) ?: 'Akun dibanned oleh Administrator.';
        } elseif ($request->duration && $request->duration !== 'unchanged') {
            $user->is_banned = false;
            $user->banned_at = null;
            $user->ban_reason = null;
            $user->expired_at = $this->calculateExpiry($request->duration);
            if ($user->expired_at && $user->expired_at->isPast()) {
                $shouldRevokeSessions = true;
            }
        } elseif ($user->is_banned && $request->has('ban_reason')) {
            $user->ban_reason = trim((string) $request->input('ban_reason', '')) ?: 'Akun dibanned oleh Administrator.';
        }

        $user->save();

        if ($request->hasAny(['total_otps', 'total_success', 'total_failed', 'total_pending'])) {
            DB::transaction(function () use ($user, $request) {
                $this->syncUserTelemetry($user, $request);
            });
        }

        if ($shouldRevokeSessions || $user->is_banned) {
            DB::table('sessions')->where('user_id', $user->id)->delete();
            RealtimeBridge::notify('user_revoked', ['uid' => (int) $user->id]);
        } else {
            RealtimeBridge::notify('user_unrevoked', ['uid' => (int) $user->id]);
        }
        RealtimeBridge::notify('monitoring', ['uid' => (int) $user->id]);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'users', 'uid' => (int) $user->id]);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'monitoring', 'uid' => (int) $user->id]);

        return redirect()->back()->with('success', 'User updated successfully');
    }

    public function destroy(User $user)
    {
        if ($user->id === auth()->id() || $user->is_admin) {
            return redirect()->back()->with('error', 'You cannot delete this protected account');
        }

        DB::table('sessions')->where('user_id', $user->id)->delete();
        $deletedUid = (int) $user->id;
        $user->delete();
        RealtimeBridge::notify('user_revoked', ['uid' => $deletedUid]);
        RealtimeBridge::notify('monitoring');
        RealtimeBridge::notify('nav_refresh', ['scope' => 'users']);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'monitoring']);
        return redirect()->back()->with('success', 'User deleted successfully');
    }

    private function syncUserTelemetry(User $user, Request $request): void
    {
        $statusMap = [
            'success' => 'total_success',
            'failed' => 'total_failed',
            'pending' => 'total_pending',
        ];

        foreach ($statusMap as $status => $field) {
            if ($request->filled($field) || $request->input($field) === 0 || $request->input($field) === '0') {
                $this->adjustUserNumbersByStatus($user, $status, max(0, (int) $request->input($field)));
            }
        }

        if ($request->filled('total_otps') || $request->input('total_otps') === 0 || $request->input('total_otps') === '0') {
            $this->adjustUserOtps($user, max(0, (int) $request->input('total_otps')));
        }
    }

    private function adjustUserNumbersByStatus(User $user, string $status, int $target): void
    {
        $current = UserNumber::where('user_id', $user->id)
            ->where('status', $status)
            ->count();

        if ($target > $current) {
            $diff = $target - $current;
            $now = Carbon::now('UTC');
            $rows = [];
            for ($i = 0; $i < $diff; $i++) {
                $tail = str_pad((string) (($i + random_int(10000, 99999)) % 100000), 5, '0', STR_PAD_LEFT);
                $digits = '266686' . $tail;
                $rows[] = [
                    'user_id' => $user->id,
                    'range_used' => '266686XXX',
                    'number' => $digits,
                    'full_number' => '+' . $digits,
                    'copy_value' => $digits,
                    'country' => 'Lesotho',
                    'operator' => 'ECONET',
                    'iso' => 'LS',
                    'status' => $status,
                    'error_reason' => $status === 'failed' ? 'Admin Telemetry Adjustment' : null,
                    'is_cleared' => true,
                    'requested_at' => $now,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }

            foreach (array_chunk($rows, 250) as $chunk) {
                UserNumber::insert($chunk);
            }
            return;
        }

        if ($target < $current) {
            $diff = $current - $target;
            $idsToDelete = UserNumber::where('user_id', $user->id)
                ->where('status', $status)
                ->orderByDesc('is_cleared')
                ->orderByDesc('id')
                ->limit($diff)
                ->pluck('id')
                ->all();

            foreach (array_chunk($idsToDelete, 500) as $chunk) {
                UserNumber::whereIn('id', $chunk)->delete();
            }
        }
    }

    private function adjustUserOtps(User $user, int $target): void
    {
        $current = UserOtp::where('user_id', $user->id)->count();

        if ($target > $current) {
            $diff = $target - $current;
            $now = Carbon::now('UTC');
            $nowFormatted = $now->format('Y-m-d H:i:s');
            $batchTag = Str::random(8);
            $rows = [];
            for ($i = 0; $i < $diff; $i++) {
                $tail = str_pad((string) (($i + random_int(10000, 99999)) % 100000), 5, '0', STR_PAD_LEFT);
                $digits = '266686' . $tail;
                $code = (string) random_int(10000, 999999);
                $rows[] = [
                    'user_id' => $user->id,
                    'user_number_id' => null,
                    'nid' => 'adj-' . $user->id . '-' . $batchTag . '-' . $i,
                    'dedup_key' => 'admin-adj-' . $user->id . '-' . $batchTag . '-' . $i,
                    'number' => $digits,
                    'otp' => "Login code: {$code}. Do not give this code to anyone, even if they say they are from Telegram!",
                    'extracted_code' => $code,
                    'country' => 'Lesotho',
                    'operator' => 'ECONET',
                    'otp_created_at' => $nowFormatted,
                    'is_read' => true,
                    'is_cleared' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }

            foreach (array_chunk($rows, 250) as $chunk) {
                UserOtp::insert($chunk);
            }
            return;
        }

        if ($target < $current) {
            $diff = $current - $target;
            $idsToDelete = UserOtp::where('user_id', $user->id)
                ->orderByDesc('is_cleared')
                ->orderByDesc('id')
                ->limit($diff)
                ->pluck('id')
                ->all();

            foreach (array_chunk($idsToDelete, 500) as $chunk) {
                UserOtp::whereIn('id', $chunk)->delete();
            }
        }
    }

    public function updateSiteLinks(Request $request)
    {
        $validated = $request->validate([
            'community_url' => 'required|string|max:255',
            'admin_username' => 'required|string|max:255',
        ]);

        SiteSettings::save(
            $validated['community_url'],
            $validated['admin_username']
        );
        RealtimeBridge::notify('nav_refresh', ['scope' => 'site_links']);

        return back();
    }

    private function normalizeUsername(mixed $raw): ?string
    {
        if (!is_string($raw)) {
            return null;
        }
        $clean = Str::lower(ltrim(trim($raw), '@'));
        return $clean !== '' ? $clean : null;
    }

    private function calculateExpiry($duration)
    {
        $now = Carbon::now();
        return match ($duration) {
            '7days' => $now->addDays(7),
            '1month' => $now->addMonth(),
            '3months' => $now->addMonths(3),
            '1year' => $now->addYear(),
            'permanent' => null,
            default => null,
        };
    }
}
