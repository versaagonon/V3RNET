<?php

namespace App\Http\Controllers;

use App\Models\UserNumber;
use App\Models\UserOtp;
use App\Services\ZenexApiService;
use App\Support\RealtimeBridge;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class ZenexController extends Controller
{
    public function __construct(private readonly ZenexApiService $zenex)
    {
    }

    public function dashboard(Request $request): Response
    {
        $user = $request->user();
        $userId = (int) $user->id;

        return Inertia::render('Dashboard', [
            'initialConsole' => $this->zenex->buildConsoleSnapshot(false, true),
            'initialOtps' => $this->zenex->getUserQueueAndOtps($userId, true, null, null, (bool) $user->is_admin),
            'initialLeaderboard' => LeaderboardController::buildLeaderboardPayload($user, 5, 'all'),
        ]);
    }

    public function getNumber(Request $request): Response
    {
        $user = $request->user();
        $userId = (int) $user->id;

        return Inertia::render('GetNumber/Index', [
            'prefillRange' => (string) $request->query('range', ''),
            'initialOtps' => $this->zenex->getUserQueueAndOtps(
                $userId,
                true,
                $request->query('date'),
                $request->query('tz'),
                (bool) $user->is_admin
            ),
        ]);
    }

    public function console(): Response
    {
        return Inertia::render('Console/Index', [
            'initialConsole' => $this->zenex->buildConsoleSnapshot(false, true),
        ]);
    }

    public function ranges(): Response
    {
        return Inertia::render('Ranges/Index', [
            'initialDirectory' => $this->zenex->buildMasterRangeDirectory(false, true),
        ]);
    }

    public function apiProvisionNumber(Request $request): JsonResponse
    {
        $userId = (int) $request->user()->id;
        if ($request->hasSession()) {
            $request->session()->save();
        }

        $rawRange = (string) $request->input('range', '');
        $normalizedRange = strtoupper(preg_replace('/[\s\-()]+/', '', trim($rawRange)) ?? '');
        $request->merge(['range' => $normalizedRange]);

        $validated = $request->validate([
            'range' => ['required', 'string', 'min:3', 'max:25', 'regex:/^\+?[0-9][0-9X]{2,23}$/'],
            'is_national' => 'boolean',
            'remove_plus' => 'boolean',
        ]);

        $cleanRange = ltrim($validated['range'], '+');

        $res = $this->zenex->provisionNumberForUser(
            $userId,
            $cleanRange,
            (bool) ($validated['is_national'] ?? false),
            (bool) ($validated['remove_plus'] ?? false),
        );

        if (! empty($res['ok'])) {
            RealtimeBridge::notify('otps', ['uid' => $userId]);
        }

        return response()->json($res, $res['ok'] ? 200 : ($res['status'] >= 400 ? $res['status'] : 400));
    }

    public function apiFetchOtps(Request $request): JsonResponse
    {
        $user = $request->user();
        $userId = (int) $user->id;
        $isAdmin = (bool) $user->is_admin;
        if ($request->hasSession()) {
            $request->session()->save();
        }

        return response()->json(
            $this->zenex->getUserQueueAndOtps(
                $userId,
                false,
                $request->query('date'),
                $request->query('tz'),
                $isAdmin
            )
        );
    }

    public function apiExportOtpsTxt(Request $request)
    {
        $export = $this->zenex->exportUserOtpsTxt(
            (int) $request->user()->id,
            $request->query('date'),
            $request->query('tz')
        );

        return response($export['content'], 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="' . $export['filename'] . '"',
        ]);
    }

    public function apiMarkNumberFailed(Request $request, int $id): JsonResponse
    {
        $userId = (int) $request->user()->id;
        $num = UserNumber::where('id', $id)->where('user_id', $userId)->firstOrFail();

        if ($num->status !== 'success') {
            $num->status = 'failed';
            $num->error_reason = $num->error_reason ?: 'Marked as failed / timeout';
            $num->save();
        }
        RealtimeBridge::notify('otps', ['uid' => $userId]);

        return response()->json(['ok' => true]);
    }

    public function apiDeleteUserNumber(Request $request, int $id): JsonResponse
    {
        $userId = (int) $request->user()->id;
        $num = UserNumber::where('id', $id)->where('user_id', $userId)->firstOrFail();

        UserOtp::where('user_id', $userId)
            ->where('user_number_id', $num->id)
            ->update(['is_cleared' => true]);

        $num->is_cleared = true;
        $num->save();
        RealtimeBridge::notify('otps', ['uid' => $userId]);

        return response()->json(['ok' => true]);
    }

    public function apiMarkOtpRead(Request $request, int $id): JsonResponse
    {
        $userId = (int) $request->user()->id;
        $otp = UserOtp::where('id', $id)->where('user_id', $userId)->firstOrFail();

        if (!$otp->is_read) {
            $otp->is_read = true;
            $otp->save();
        }

        return response()->json(['ok' => true]);
    }

    public function apiClearHistory(Request $request): JsonResponse
    {
        $userId = (int) $request->user()->id;

        UserOtp::where('user_id', $userId)
            ->where('is_cleared', false)
            ->update(['is_cleared' => true]);

        UserNumber::where('user_id', $userId)
            ->where('is_cleared', false)
            ->update(['is_cleared' => true]);
        RealtimeBridge::notify('otps', ['uid' => $userId]);

        return response()->json(['ok' => true]);
    }

    public function apiConsoleSnapshot(Request $request): JsonResponse
    {
        $force = $request->boolean('fresh', false);
        return response()->json($this->zenex->buildConsoleSnapshot($force));
    }

    public function apiMasterRanges(Request $request): JsonResponse
    {
        $force = $request->boolean('fresh', false);
        return response()->json($this->zenex->buildMasterRangeDirectory($force));
    }
}
