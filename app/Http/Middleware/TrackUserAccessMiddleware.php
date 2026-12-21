<?php

namespace App\Http\Middleware;

use App\Services\AccessMonitorService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class TrackUserAccessMiddleware
{
    public function __construct(private readonly AccessMonitorService $monitor)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        return $next($request);
    }

    public function terminate(Request $request, Response $response): void
    {
        try {
            if ($request->user()) {
                $this->monitor->recordRequest($request);
            }
        } catch (\Throwable) {
            // Never disrupt user traffic if telemetry write fails
        }
    }
}
