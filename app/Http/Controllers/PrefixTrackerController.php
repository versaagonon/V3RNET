<?php

namespace App\Http\Controllers;

use App\Services\PrefixTrackerService;
use App\Support\RealtimeBridge;
use App\Support\UserTimezone;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\Response as SymfonyResponse;

class PrefixTrackerController extends Controller
{
    public function __construct(private readonly PrefixTrackerService $tracker)
    {
    }

    public function index(Request $request): Response
    {
        $this->ensureAuthorized($request);
        $date = $this->sanitizeDate($request->query('date'));
        $displayTz = UserTimezone::resolveFromRequest($request);

        return Inertia::render('PrefixTracker/Index', [
            'initialTracker' => $this->tracker->getDailySnapshot($date, $displayTz),
        ]);
    }

    public function apiSnapshot(Request $request): JsonResponse
    {
        $this->ensureAuthorized($request);
        $date = $this->sanitizeDate($request->query('date'));
        $displayTz = UserTimezone::resolveFromRequest($request);
        if ($request->hasSession()) {
            $request->session()->save();
        }

        // Opportunistic 30-second standby sync (non-blocking if another worker holds the lock)
        $this->tracker->syncIfDue(PrefixTrackerService::DEFAULT_INTERVAL_SECONDS, false, 'web-standby');

        return response()->json($this->tracker->getDailySnapshot($date, $displayTz));
    }

    public function apiForceSync(Request $request): JsonResponse
    {
        $this->ensureAuthorized($request);
        $date = $this->sanitizeDate($request->input('date') ?? $request->query('date'));
        $displayTz = UserTimezone::resolveFromRequest($request);
        $syncResult = $this->tracker->syncIfDue(0, true, 'manual-sync');
        RealtimeBridge::notify('prefix_tracker');

        return response()->json([
            'ok' => true,
            'sync' => $syncResult,
            'snapshot' => $this->tracker->getDailySnapshot($date, $displayTz),
        ]);
    }

    public function exportTxt(Request $request): SymfonyResponse
    {
        $this->ensureAuthorized($request);
        $date = $this->sanitizeDate($request->query('date'))
            ?? Carbon::now(PrefixTrackerService::TZ)->format('Y-m-d');
        $service = trim((string) $request->query('service', 'ALL'));

        $txt = $this->tracker->exportDailyTxt($date, $service);

        $safeServiceSlug = preg_replace('/[^A-Z0-9_-]/', '', strtoupper($service)) ?: 'ALL';
        $filename = $safeServiceSlug !== 'ALL'
            ? "v3rnet-rekap-prefix-{$date}-{$safeServiceSlug}.txt"
            : "v3rnet-rekap-prefix-{$date}.txt";

        return response($txt, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
            'Cache-Control' => 'no-store, no-cache, must-revalidate',
        ]);
    }

    public function analytics(Request $request): Response
    {
        $this->ensureAdminOnly($request);
        $days = (int) $request->query('days', 7);
        $service = trim((string) $request->query('service', 'ALL')) ?: 'ALL';
        $search = trim((string) $request->query('search', ''));
        $displayTz = UserTimezone::resolveFromRequest($request);

        return Inertia::render('PrefixTracker/Analytics', [
            'initialAnalytics' => $this->tracker->getTimePatternAnalytics($days, $service, true, $displayTz),
            'initialSearch' => $search,
        ]);
    }

    public function apiAnalytics(Request $request): JsonResponse
    {
        $this->ensureAdminOnly($request);
        $days = (int) $request->query('days', 7);
        $service = trim((string) $request->query('service', 'ALL')) ?: 'ALL';
        $displayTz = UserTimezone::resolveFromRequest($request);
        if ($request->hasSession()) {
            $request->session()->save();
        }

        // Opportunistic 5-second standby sync so live probability stays fresh
        $this->tracker->syncIfDue(PrefixTrackerService::DEFAULT_INTERVAL_SECONDS, false, 'analytics-standby');

        return response()->json(
            $this->tracker->getTimePatternAnalytics($days, $service, true, $displayTz)
        );
    }

    public function successList(Request $request): Response
    {
        $this->ensureAdminOnly($request);
        $displayTz = UserTimezone::resolveFromRequest($request);
        $date = $this->sanitizeDate($request->query('date'));

        return Inertia::render('PrefixTracker/SuccessList', [
            'initialSuccess' => $this->tracker->getSuccessPrefixSnapshot($displayTz, false, $date),
        ]);
    }

    public function apiSuccessList(Request $request): JsonResponse
    {
        $this->ensureAdminOnly($request);
        $displayTz = UserTimezone::resolveFromRequest($request);
        $date = $this->sanitizeDate($request->query('date'));
        if ($request->hasSession()) {
            $request->session()->save();
        }

        return response()->json(
            $this->tracker->getSuccessPrefixSnapshot($displayTz, true, $date)
        );
    }

    private function ensureAdminOnly(Request $request): void
    {
        $user = $request->user();
        if (! $user || ! $user->is_admin) {
            abort(404);
        }
    }

    private function ensureAuthorized(Request $request): void
    {
        $user = $request->user();
        if (! $user || (! $user->is_admin && strtolower(trim((string) $user->role)) !== 'vvip')) {
            abort(404);
        }
    }

    private function sanitizeDate(mixed $raw): ?string
    {
        if (!is_string($raw)) {
            return null;
        }
        $trimmed = trim($raw);
        return preg_match('/^\d{4}-\d{2}-\d{2}$/', $trimmed) ? $trimmed : null;
    }
}
