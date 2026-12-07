<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Models\UserNumber;
use App\Models\UserOtp;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;

class UserController extends Controller
{
    public function index()
    {
        $websiteUsersQuery = User::where('is_admin', false);

        $totalUsers = (clone $websiteUsersQuery)->count();
        $activeUsers = (clone $websiteUsersQuery)
            ->where(function ($q) {
                $q->whereNull('expired_at')->orWhere('expired_at', '>', now());
            })
            ->count();

        $totalRequests = UserNumber::count();
        $totalSuccess = UserNumber::where('status', 'success')->count();
        $totalOtps = UserOtp::count();

        $users = User::where('id', '!=', auth()->id())
            ->select(['id', 'name', 'username', 'email', 'phone_number', 'avatar_path', 'is_admin', 'role', 'expired_at', 'created_at'])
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

        return Inertia::render('Users/Index', [
            'users' => $users,
            'stats' => [
                'total_users' => $totalUsers,
                'active_users' => $activeUsers,
                'total_requests' => $totalRequests,
                'total_success' => $totalSuccess,
                'total_otps' => $totalOtps,
            ],
        ]);
    }

    public function store(Request $request)
    {
        $normalizedUsername = $this->normalizeUsername($request->input('username'));
        $request->merge(['username' => $normalizedUsername]);

        $request->validate([
            'name' => 'required|string|max:255',
            'username' => ['nullable', 'string', 'min:3', 'max:32', 'regex:/^[a-z0-9_.-]+$/', 'unique:users,username'],
            'email' => 'required|string|lowercase|email|max:255|unique:users,email',
            'phone_number' => 'nullable|string|max:20',
            'password' => ['required', 'string', Password::defaults()],
            'duration' => 'required|string|in:7days,1month,3months,1year',
            'role' => 'nullable|string|in:user,vvip',
        ]);

        $expiry = $this->calculateExpiry($request->duration);
        $role = $request->input('role') === 'vvip' ? 'vvip' : 'user';

        User::create([
            'name' => $request->name,
            'username' => $normalizedUsername,
            'email' => $request->email,
            'phone_number' => $request->phone_number,
            'avatar_path' => 'images/profile/default.png',
            'password' => Hash::make($request->password),
            'expired_at' => $expiry,
            'is_admin' => false,
            'role' => $role,
        ]);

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
            'phone_number' => 'nullable|string|max:20',
            'password' => ['nullable', 'string', Password::defaults()],
            'duration' => 'nullable|string|in:7days,1month,3months,1year,unchanged',
            'role' => 'nullable|string|in:user,vvip',
        ]);

        $user->name = $request->name;
        $user->username = $normalizedUsername;
        $user->email = $request->email;
        $user->phone_number = $request->phone_number;
        if ($request->filled('role')) {
            $user->role = $request->input('role') === 'vvip' ? 'vvip' : 'user';
        }

        $shouldRevokeSessions = false;
        if ($request->filled('password')) {
            $user->password = Hash::make($request->password);
            $shouldRevokeSessions = true;
        }

        if ($request->duration && $request->duration !== 'unchanged') {
            $user->expired_at = $this->calculateExpiry($request->duration);
            if ($user->expired_at && $user->expired_at->isPast()) {
                $shouldRevokeSessions = true;
            }
        }

        $user->save();

        if ($shouldRevokeSessions) {
            DB::table('sessions')->where('user_id', $user->id)->delete();
        }

        return redirect()->back()->with('success', 'User updated successfully');
    }

    public function destroy(User $user)
    {
        if ($user->id === auth()->id() || $user->is_admin) {
            return redirect()->back()->with('error', 'You cannot delete this protected account');
        }

        DB::table('sessions')->where('user_id', $user->id)->delete();
        $user->delete();
        return redirect()->back()->with('success', 'User deleted successfully');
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
            default => null,
        };
    }
}
