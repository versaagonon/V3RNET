<?php

namespace App\Http\Controllers;

use App\Models\User;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Inertia\Response;

class LeaderboardController extends Controller
{
    public const VALID_PERIODS = ['all', '30d', '7d', 'today'];

    public static function buildAllRankedRows(string $period = 'all'): array
    {
        $period = in_array($period, self::VALID_PERIODS, true) ? $period : 'all';
        $sinceUtc = self::resolveSinceUtc($period);

        $otpCountsQuery = DB::table('user_otps')
            ->select('user_id', DB::raw('COUNT(*) as total_hits'))
            ->groupBy('user_id');

        $numCountsQuery = DB::table('user_numbers')
            ->select('user_id', DB::raw('COUNT(*) as total_numbers'))
            ->groupBy('user_id');

        if ($sinceUtc !== null) {
            $otpCountsQuery->where('created_at', '>=', $sinceUtc);
            $numCountsQuery->where('created_at', '>=', $sinceUtc);
        }

        $otpMap = $otpCountsQuery->pluck('total_hits', 'user_id');
        $numMap = $numCountsQuery->pluck('total_numbers', 'user_id');

        $users = User::query()
            ->where('is_admin', false)
            ->where(function ($q): void {
                $q->whereNull('role')
                    ->orWhereRaw('LOWER(role) != ?', ['admin']);
            })
            ->select(['id', 'name', 'avatar_path', 'role', 'is_admin'])
            ->get();

        $ranked = $users->map(static function (User $u) use ($otpMap, $numMap) {
            $hits = (int) ($otpMap[$u->id] ?? 0);
            $numbers = (int) ($numMap[$u->id] ?? 0);
            $hitRate = $numbers > 0
                ? round(min(999.9, ($hits / $numbers) * 100), 1)
                : ($hits > 0 ? 100.0 : 0.0);

            return [
                'id' => (int) $u->id,
                'name' => (string) $u->name,
                'avatar_url' => $u->avatar_url,
                'role' => strtolower((string) ($u->role ?: 'user')),
                'total_hits' => $hits,
                'total_numbers' => $numbers,
                'hit_rate' => $hitRate,
                'is_me' => false,
            ];
        })->sort(static function (array $a, array $b) {
            if ($a['total_hits'] !== $b['total_hits']) {
                return $b['total_hits'] <=> $a['total_hits'];
            }
            if ($a['hit_rate'] !== $b['hit_rate']) {
                return $b['hit_rate'] <=> $a['hit_rate'];
            }
            if ($a['total_numbers'] !== $b['total_numbers']) {
                return $b['total_numbers'] <=> $a['total_numbers'];
            }

            return $a['id'] <=> $b['id'];
        })->values()->all();

        foreach ($ranked as $idx => &$row) {
            $row['rank'] = $idx + 1;
        }
        unset($row);

        return [
            'period' => $period,
            'total_participants' => count($ranked),
            'ranked' => $ranked,
            'generated_at' => now()->toIso8601String(),
        ];
    }

    public static function buildLeaderboardPayload(User $currentUser, int $limit = 20, string $period = 'all'): array
    {
        $period = in_array($period, self::VALID_PERIODS, true) ? $period : 'all';
        $sinceUtc = self::resolveSinceUtc($period);

        $otpCountsQuery = DB::table('user_otps')
            ->select('user_id', DB::raw('COUNT(*) as total_hits'))
            ->groupBy('user_id');

        $numCountsQuery = DB::table('user_numbers')
            ->select('user_id', DB::raw('COUNT(*) as total_numbers'))
            ->groupBy('user_id');

        if ($sinceUtc !== null) {
            $otpCountsQuery->where('created_at', '>=', $sinceUtc);
            $numCountsQuery->where('created_at', '>=', $sinceUtc);
        }

        $otpMap = $otpCountsQuery->pluck('total_hits', 'user_id');
        $numMap = $numCountsQuery->pluck('total_numbers', 'user_id');

        $users = User::query()
            ->where('is_admin', false)
            ->where(function ($q): void {
                $q->whereNull('role')
                    ->orWhereRaw('LOWER(role) != ?', ['admin']);
            })
            ->select(['id', 'name', 'avatar_path', 'role', 'is_admin'])
            ->get();

        $ranked = $users->map(static function (User $u) use ($otpMap, $numMap, $currentUser) {
            $hits = (int) ($otpMap[$u->id] ?? 0);
            $numbers = (int) ($numMap[$u->id] ?? 0);
            $hitRate = $numbers > 0
                ? round(min(999.9, ($hits / $numbers) * 100), 1)
                : ($hits > 0 ? 100.0 : 0.0);

            return [
                'id' => (int) $u->id,
                'name' => (string) $u->name,
                'avatar_url' => $u->avatar_url,
                'role' => strtolower((string) ($u->role ?: 'user')),
                'total_hits' => $hits,
                'total_numbers' => $numbers,
                'hit_rate' => $hitRate,
                'is_me' => (int) $u->id === (int) $currentUser->id,
            ];
        })->sort(static function (array $a, array $b) {
            if ($a['total_hits'] !== $b['total_hits']) {
                return $b['total_hits'] <=> $a['total_hits'];
            }
            if ($a['hit_rate'] !== $b['hit_rate']) {
                return $b['hit_rate'] <=> $a['hit_rate'];
            }
            if ($a['total_numbers'] !== $b['total_numbers']) {
                return $b['total_numbers'] <=> $a['total_numbers'];
            }

            return $a['id'] <=> $b['id'];
        })->values();

        $entries = [];
        $meEntry = null;

        foreach ($ranked as $idx => $row) {
            $row['rank'] = $idx + 1;
            if ($row['is_me']) {
                $meEntry = $row;
            }
            if ($idx < $limit) {
                $entries[] = $row;
            }
        }

        $isCurrentAdmin = (bool) $currentUser->is_admin || strtolower((string) ($currentUser->role ?? '')) === 'admin';
        if ($meEntry === null && ! $isCurrentAdmin) {
            $meEntry = [
                'id' => (int) $currentUser->id,
                'rank' => $ranked->count() + 1,
                'name' => (string) $currentUser->name,
                'avatar_url' => $currentUser->avatar_url,
                'role' => strtolower((string) ($currentUser->role ?: 'user')),
                'total_hits' => 0,
                'total_numbers' => 0,
                'hit_rate' => 0.0,
                'is_me' => true,
            ];
        }

        return [
            'period' => $period,
            'total_participants' => $ranked->count(),
            'entries' => $entries,
            'me' => $meEntry,
            'generated_at' => now()->toIso8601String(),
        ];
    }

    public function index(Request $request): Response
    {
        $period = (string) $request->query('period', 'all');

        return Inertia::render('Leaderboard/Index', [
            'initialLeaderboard' => self::buildLeaderboardPayload($request->user(), 20, $period),
        ]);
    }

    public function apiIndex(Request $request): JsonResponse
    {
        $period = (string) $request->query('period', 'all');
        $limit = max(1, min(50, (int) $request->query('limit', 20)));

        return response()->json(
            self::buildLeaderboardPayload($request->user(), $limit, $period)
        );
    }

    private static function resolveSinceUtc(string $period): ?Carbon
    {
        return match ($period) {
            'today' => now()->startOfDay()->utc(),
            '7d' => now()->subDays(7)->utc(),
            '30d' => now()->subDays(30)->utc(),
            default => null,
        };
    }
}
