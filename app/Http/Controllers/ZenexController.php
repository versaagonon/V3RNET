<?php

namespace App\Http\Controllers;

use App\Services\ZenexApiService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class ZenexController extends Controller
{
    public function __construct(private readonly ZenexApiService $zenex)
    {
    }

    public function dashboard(): Response
    {
        return Inertia::render('Dashboard', [
            'initialConsole' => $this->zenex->buildConsoleSnapshot(),
            'initialOtps' => $this->zenex->fetchOtps(),
        ]);
    }

    public function getNumber(Request $request): Response
    {
        return Inertia::render('GetNumber/Index', [
            'prefillRange' => (string) $request->query('range', ''),
            'initialRanges' => $this->zenex->buildMasterRangeDirectory(),
            'initialOtps' => $this->zenex->fetchOtps(),
        ]);
    }

    public function console(): Response
    {
        return Inertia::render('Console/Index', [
            'initialConsole' => $this->zenex->buildConsoleSnapshot(),
        ]);
    }

    public function ranges(): Response
    {
        return Inertia::render('Ranges/Index', [
            'initialDirectory' => $this->zenex->buildMasterRangeDirectory(),
        ]);
    }

    public function apiProvisionNumber(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'range' => 'required|string|max:32',
            'is_national' => 'boolean',
            'remove_plus' => 'boolean',
        ]);

        $res = $this->zenex->provisionNumber(
            $validated['range'],
            (bool) ($validated['is_national'] ?? false),
            (bool) ($validated['remove_plus'] ?? false),
        );

        return response()->json($res, $res['ok'] ? 200 : ($res['status'] >= 400 ? $res['status'] : 400));
    }

    public function apiFetchOtps(): JsonResponse
    {
        return response()->json($this->zenex->fetchOtps());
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
