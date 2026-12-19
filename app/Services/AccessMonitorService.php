<?php

namespace App\Services;

use App\Models\User;
use App\Models\UserAccessDevice;
use App\Models\UserAccessLog;
use App\Support\RealtimeBridge;
use App\Support\UserTimezone;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;

class AccessMonitorService
{
    public function tablesReady(): bool
    {
        try {
            return (bool) Cache::remember('v3r_access_mon_tables_v1', 30, static function (): bool {
                return Schema::hasTable('user_access_devices') && Schema::hasTable('user_access_logs');
            });
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Extracts deep client, IP, proxy/forwarder, OS/Device, and Python/Node.js/Script forensic signals.
     *
     * @return array<string, mixed>
     */
    public function inspectRequest(Request $request): array
    {
        $cfIp = trim((string) $request->header('CF-Connecting-IP', ''));
        $realIp = trim((string) $request->header('X-Real-IP', ''));
        $xffRaw = trim((string) $request->header('X-Forwarded-For', ''));
        $viaRaw = trim((string) $request->header('Via', ''));
        $forwardedRaw = trim((string) $request->header('Forwarded', ''));
        $fallbackIp = trim((string) $request->ip()) ?: '0.0.0.0';

        $xffHops = [];
        if ($xffRaw !== '') {
            foreach (explode(',', $xffRaw) as $part) {
                $candidate = trim($part);
                if ($candidate !== '' && filter_var($candidate, FILTER_VALIDATE_IP)) {
                    $xffHops[] = $candidate;
                }
            }
        }
        $xffUnique = array_values(array_unique($xffHops));

        $primaryIp = $fallbackIp;
        if ($cfIp !== '' && filter_var($cfIp, FILTER_VALIDATE_IP)) {
            $primaryIp = $cfIp;
        } elseif (! empty($xffUnique)) {
            $primaryIp = $xffUnique[0];
        } elseif ($realIp !== '' && filter_var($realIp, FILTER_VALIDATE_IP)) {
            $primaryIp = $realIp;
        }

        $chainParts = [];
        if ($cfIp !== '') {
            $chainParts[] = "CF:{$cfIp}";
        }
        if ($realIp !== '' && $realIp !== $cfIp) {
            $chainParts[] = "Real:{$realIp}";
        }
        if (! empty($xffUnique)) {
            $chainParts[] = 'XFF:' . implode(' -> ', array_slice($xffUnique, 0, 5));
        }
        if ($viaRaw !== '') {
            $chainParts[] = 'Via:' . substr($viaRaw, 0, 80);
        }
        if ($forwardedRaw !== '') {
            $chainParts[] = 'Fwd:' . substr($forwardedRaw, 0, 80);
        }
        $forwardedChain = ! empty($chainParts) ? substr(implode(' | ', $chainParts), 0, 500) : null;

        // Proxy / Multi-hop detection (ignoring single standard Cloudflare/Nginx reverse proxy hop)
        $publicXffCount = count(array_filter(
            $xffUnique,
            static fn (string $ip): bool => (bool) filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)
        ));
        $isProxyForwarded = $viaRaw !== '' || $forwardedRaw !== '' || $publicXffCount >= 2;

        // Country Code from CDN headers or cached GeoIP
        $countryCode = null;
        foreach (['CF-IPCountry', 'X-Country-Code', 'X-Vercel-IP-Country', 'GeoIP-Country-Code'] as $hName) {
            $cc = strtoupper(trim((string) $request->header($hName, '')));
            if (preg_match('/^[A-Z]{2}$/', $cc) && ! in_array($cc, ['XX', 'T1'], true)) {
                $countryCode = $cc;
                break;
            }
        }
        if ($countryCode === null && $primaryIp !== '') {
            $cachedCc = Cache::get('v3rnet_geo_cc_' . md5($primaryIp));
            if (is_string($cachedCc) && preg_match('/^[A-Z]{2}$/', $cachedCc)) {
                $countryCode = $cachedCc;
            }
        }

        $ua = trim((string) $request->userAgent());
        $uaLower = strtolower($ua);
        $path = ltrim($request->path(), '/');
        $isApiEndpoint = str_starts_with($path, 'v3rnet/api/');

        $secChUa = substr(trim((string) $request->header('Sec-CH-UA', '')), 0, 140);
        $secChPlatform = substr(trim((string) $request->header('Sec-CH-UA-Platform', ''), " \t\"'"), 0, 40);
        $secFetchMode = strtolower(trim((string) $request->header('Sec-Fetch-Mode', '')));
        $secFetchSite = strtolower(trim((string) $request->header('Sec-Fetch-Site', '')));
        $acceptLang = substr(trim((string) $request->header('Accept-Language', '')), 0, 80);
        $xRequestedWith = trim((string) $request->header('X-Requested-With', ''));
        $xInertia = trim((string) $request->header('X-Inertia', ''));
        $referer = substr(trim((string) $request->header('Referer', '')), 0, 140);
        $origin = substr(trim((string) $request->header('Origin', '')), 0, 100);

        $headerSignals = array_filter([
            'sec_ch_ua' => $secChUa ?: null,
            'sec_ch_platform' => $secChPlatform ?: null,
            'sec_fetch_mode' => $secFetchMode ?: null,
            'sec_fetch_site' => $secFetchSite ?: null,
            'accept_lang' => $acceptLang ?: null,
            'x_req_with' => $xRequestedWith ?: null,
            'x_inertia' => $xInertia ?: null,
            'origin' => $origin ?: null,
            'referer' => $referer ?: null,
            'via' => $viaRaw ?: null,
        ]);

        // Classify Client Runtime / Script / Forwarder vs Real Browser
        $clientKind = 'browser';
        $clientLabel = 'Browser';
        $deviceType = 'desktop';
        $browserName = null;
        $osName = null;
        $deviceModel = null;
        $isAutomated = false;

        if ($ua === '' || strlen($ua) < 10) {
            $clientKind = 'cookie_forwarder';
            $clientLabel = 'Script / Forwarder (Tanpa User-Agent)';
            $deviceType = 'bot_script';
            $browserName = 'Empty UA';
            $osName = 'Script Runtime';
            $isAutomated = true;
        } elseif (preg_match('/(python-requests|python-urllib|aiohttp|httpx|urllib3|pycurl|scrapy|telethon|pyrogram|python\/[\d.]+)/i', $ua, $m)) {
            $lib = strtolower($m[1]);
            $clientKind = 'python';
            $clientLabel = 'Python Script (' . $m[1] . ')';
            if (str_contains($lib, 'aiohttp')) {
                $clientLabel = 'Python Async (aiohttp)';
            } elseif (str_contains($lib, 'httpx')) {
                $clientLabel = 'Python Bot (httpx)';
            } elseif (str_contains($lib, 'python-requests')) {
                $clientLabel = 'Python Requests';
            }
            $deviceType = 'bot_script';
            $browserName = 'Python';
            $osName = 'Python Runtime';
            $isAutomated = true;
        } elseif (preg_match('/(node-fetch|undici|axios\/[\d.]+|got\s*\(|superagent|node\/v?[\d.]+|nodejs|bun\/[\d.]+|deno\/[\d.]+)/i', $ua, $m)) {
            $clientKind = 'nodejs';
            $clientLabel = 'Node.js / JS Forwarder (' . trim($m[1]) . ')';
            $deviceType = 'bot_script';
            $browserName = 'Node.js';
            $osName = 'Node Runtime';
            $isAutomated = true;
        } elseif (preg_match('/(curl\/[\d.]+|libcurl|wget\/[\d.]+|httpie\/[\d.]+)/i', $ua, $m)) {
            $clientKind = 'curl_cli';
            $clientLabel = 'CLI / Terminal (' . $m[1] . ')';
            $deviceType = 'bot_script';
            $browserName = 'cURL/CLI';
            $osName = 'Command Line';
            $isAutomated = true;
        } elseif (preg_match('/(go-http-client|okhttp|apache-httpclient|java\/[\d.]+|guzzlehttp|reqwest|ruby|faraday)/i', $ua, $m)) {
            $clientKind = 'go_http';
            $clientLabel = 'HTTP Forwarder Bot (' . $m[1] . ')';
            $deviceType = 'bot_script';
            $browserName = $m[1];
            $osName = 'Server Script';
            $isAutomated = true;
        } elseif (preg_match('/(postmanruntime|insomnia|bruno|thunder client|paw\/)/i', $ua, $m)) {
            $clientKind = 'api_tool';
            $clientLabel = 'API Tool (' . $m[1] . ')';
            $deviceType = 'bot_script';
            $browserName = $m[1];
            $osName = 'API Client';
            $isAutomated = true;
        } elseif (preg_match('/(headlesschrome|phantomjs|playwright|puppeteer|selenium|webdriver|cypress)/i', $ua, $m)) {
            $clientKind = 'headless_bot';
            $clientLabel = 'Headless Bot (' . $m[1] . ')';
            $deviceType = 'bot_script';
            $browserName = 'Headless';
            $osName = 'Automation';
            $isAutomated = true;
        } else {
            // Parse OS + Device Model
            [$osName, $deviceType, $deviceModel] = $this->parseOsAndModel($ua, $secChPlatform);
            $browserName = $this->parseBrowserName($ua, $secChUa);

            if (in_array($browserName, ['Telegram WebView', 'WhatsApp WebView', 'Instagram WebView', 'Facebook WebView'], true)) {
                $clientKind = 'in_app';
            }

            // Detect Spoofed-UA Cookie Forwarders hitting internal JSON APIs without browser headers!
            $missingBrowserLang = $acceptLang === '';
            $missingAllFetchSignals = $secFetchMode === ''
                && $secFetchSite === ''
                && strtolower($xRequestedWith) !== 'xmlhttprequest'
                && $xInertia === ''
                && $referer === '';

            if ($isApiEndpoint && ($missingBrowserLang || $missingAllFetchSignals)) {
                $clientKind = 'cookie_forwarder';
                $clientLabel = 'Cookie Forwarder / Script (Spoofed ' . ($browserName ?: 'Browser') . ')';
                $deviceType = 'bot_script';
                $isAutomated = true;
            } else {
                $modelSuffix = $deviceModel ? " ({$deviceModel})" : '';
                $clientLabel = trim(($browserName ?: 'Browser') . ' • ' . ($osName ?: 'Unknown OS') . $modelSuffix);
            }
        }

        $sessionHash = null;
        if ($request->hasSession()) {
            try {
                $sid = (string) $request->session()->getId();
                if ($sid !== '') {
                    $sessionHash = substr(hash('sha256', $sid), 0, 16);
                }
            } catch (\Throwable) {
                $sessionHash = null;
            }
        }

        // Fingerprint uniquely identifies (IP + ClientKind + OS + Browser + Model + UA core)
        $fpSeed = implode('|', [
            $primaryIp,
            $clientKind,
            $osName ?? '',
            $browserName ?? '',
            $deviceModel ?? '',
            substr($uaLower, 0, 180),
        ]);
        $fingerprintHash = hash('sha256', $fpSeed);

        return [
            'fingerprint_hash' => $fingerprintHash,
            'ip_address' => $primaryIp,
            'forwarded_chain' => $forwardedChain,
            'country_code' => $countryCode,
            'client_kind' => $clientKind,
            'client_label' => substr($clientLabel, 0, 175),
            'device_type' => $deviceType,
            'browser_name' => $browserName,
            'os_name' => $osName,
            'device_model' => $deviceModel,
            'user_agent' => substr($ua, 0, 1000),
            'header_signals' => $headerSignals,
            'is_automated' => $isAutomated,
            'is_proxy_forwarded' => $isProxyForwarded,
            'session_id_hash' => $sessionHash,
            'is_api_endpoint' => $isApiEndpoint,
        ];
    }

    /**
     * Records user access activity, detects account sharing, multi-device usage, and script/forwarder bots.
     */
    public function recordRequest(Request $request): void
    {
        $user = $request->user();
        if (! $user || ! $this->tablesReady()) {
            return;
        }

        $path = ltrim($request->path(), '/');
        // Skip admin's own monitoring polling endpoint to prevent self-noise
        if (str_starts_with($path, 'v3rnet/api/admin/monitoring') || $path === 'up') {
            return;
        }

        $userId = (int) $user->id;
        $sig = $this->inspectRequest($request);
        $fp = $sig['fingerprint_hash'];
        $routeName = $request->route()?->getName();
        $method = strtoupper($request->method());

        $isSensitiveAction = in_array($routeName, [
            'v3rnet.api.getnum',
            'v3rnet.api.extractor.send-code',
            'v3rnet.api.extractor.verify',
            'v3rnet.api.prefix-tracker.export',
            'v3rnet.api.otps.export',
            'login',
        ], true) || ($method === 'POST' && ! str_contains((string) $routeName, '.read'));

        // Smart 25s heartbeat buffer per (user_id + fingerprint) so 4s polling doesn't hammer DB
        $hbKey = "v3r_acc_hb:{$userId}:{$fp}";
        $buffered = Cache::get($hbKey);

        if (is_array($buffered) && ! $sig['is_automated'] && ! $isSensitiveAction) {
            $buffered['hits'] = (int) ($buffered['hits'] ?? 1) + 1;
            if ($sig['is_api_endpoint']) {
                $buffered['api_hits'] = (int) ($buffered['api_hits'] ?? 0) + 1;
            }
            Cache::put($hbKey, $buffered, 35);
            return;
        }

        $extraHits = is_array($buffered) ? max(1, (int) ($buffered['hits'] ?? 1)) : 1;
        $extraApiHits = (is_array($buffered) ? (int) ($buffered['api_hits'] ?? 0) : 0) + ($sig['is_api_endpoint'] ? 1 : 0);
        Cache::put($hbKey, ['hits' => 0, 'api_hits' => 0], 25);

        $now = now();
        $existingDevice = UserAccessDevice::query()
            ->where('user_id', $userId)
            ->where('fingerprint_hash', $fp)
            ->first();

        $isNewDeviceFp = $existingDevice === null;

        if ($isNewDeviceFp) {
            // Check previous devices for this user BEFORE inserting so we know if IP/Device changed
            $recentDevices = UserAccessDevice::query()
                ->where('user_id', $userId)
                ->orderByDesc('last_seen_at')
                ->limit(15)
                ->get();

            UserAccessDevice::create([
                'user_id' => $userId,
                'fingerprint_hash' => $fp,
                'ip_address' => $sig['ip_address'],
                'forwarded_chain' => $sig['forwarded_chain'],
                'country_code' => $sig['country_code'],
                'client_kind' => $sig['client_kind'],
                'client_label' => $sig['client_label'],
                'device_type' => $sig['device_type'],
                'browser_name' => $sig['browser_name'],
                'os_name' => $sig['os_name'],
                'device_model' => $sig['device_model'],
                'user_agent' => $sig['user_agent'],
                'header_signals' => $sig['header_signals'],
                'is_automated' => $sig['is_automated'],
                'is_proxy_forwarded' => $sig['is_proxy_forwarded'],
                'session_id_hash' => $sig['session_id_hash'],
                'last_route' => $routeName ?: substr('/' . $path, 0, 175),
                'last_method' => $method,
                'total_hits' => $extraHits,
                'api_hits' => $extraApiHits,
                'first_seen_at' => $now,
                'last_seen_at' => $now,
            ]);

            if (! $sig['is_automated']) {
                $hadOtherIp = $recentDevices->contains(fn (UserAccessDevice $d): bool => $d->ip_address !== $sig['ip_address']);
                $hadOtherOs = $recentDevices->contains(
                    fn (UserAccessDevice $d): bool => ! empty($d->os_name) && ! empty($sig['os_name']) && $d->os_name !== $sig['os_name']
                );

                if ($recentDevices->isEmpty()) {
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'new_device', 'info', "Perangkat pertama terdaftar: {$sig['client_label']} ({$sig['ip_address']})");
                } elseif ($hadOtherOs) {
                    $prevOs = (string) ($recentDevices->first()?->os_name ?? 'Perangkat Lain');
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'new_device', 'warning', "Perangkat/OS baru terdeteksi: {$sig['client_label']} (sebelumnya {$prevOs})");
                } elseif ($hadOtherIp) {
                    $prevIp = (string) ($recentDevices->first()?->ip_address ?? '-');
                    $sameIspCgnat = $prevIp !== '-' && $this->isSameIpNetworkBucket($prevIp, (string) $sig['ip_address']);
                    $ipMsg = $sameIspCgnat
                        ? "Rotasi IP ISP/CGNAT {$sig['ip_address']} (sebelumnya {$prevIp}) • {$sig['client_label']}"
                        : "Akses dari IP baru {$sig['ip_address']} (sebelumnya {$prevIp}) • {$sig['client_label']}";
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'ip_change', 'info', $ipMsg);
                } else {
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'new_device', 'info', "Sesi browser baru: {$sig['client_label']} ({$sig['ip_address']})");
                }
            }
        } else {
            $existingDevice->ip_address = $sig['ip_address'];
            $existingDevice->forwarded_chain = $sig['forwarded_chain'] ?: $existingDevice->forwarded_chain;
            $existingDevice->country_code = $sig['country_code'] ?: $existingDevice->country_code;
            $existingDevice->header_signals = ! empty($sig['header_signals']) ? $sig['header_signals'] : $existingDevice->header_signals;
            $existingDevice->is_automated = $existingDevice->is_automated || $sig['is_automated'];
            $existingDevice->is_proxy_forwarded = $existingDevice->is_proxy_forwarded || $sig['is_proxy_forwarded'];
            $existingDevice->session_id_hash = $sig['session_id_hash'] ?: $existingDevice->session_id_hash;
            $existingDevice->last_route = $routeName ?: substr('/' . $path, 0, 175);
            $existingDevice->last_method = $method;
            $existingDevice->total_hits = (int) $existingDevice->total_hits + $extraHits;
            $existingDevice->api_hits = (int) $existingDevice->api_hits + $extraApiHits;
            $existingDevice->last_seen_at = $now;
            $existingDevice->save();
        }

        // 1) CRITICAL: Python / Node.js / cURL / Headless / Cookie Forwarder Detection
        if ($sig['is_automated']) {
            $autoDedupKey = "v3r_mon_auto:{$userId}:{$sig['client_kind']}:{$sig['ip_address']}";
            if (! Cache::has($autoDedupKey)) {
                Cache::put($autoDedupKey, 1, 90);
                $evType = $sig['client_kind'] === 'cookie_forwarder' ? 'forwarder_detected' : 'script_detected';
                $msg = $sig['client_kind'] === 'cookie_forwarder'
                    ? "Terdeteksi Cookie Forwarder / Script Non-Browser mengakses /{$path} ({$sig['client_label']})"
                    : "Terdeteksi Bot / Script Otomatis [{$sig['client_label']}] mengakses /{$path}";
                $this->writeEventLog($userId, $sig, $method, $path, $routeName, $evType, 'critical', $msg);
            }
        }

        // 2) CRITICAL: Concurrent Account Sharing / Cloned Session Cookie Detection (CGNAT-aware + Ping-Pong verified)
        $pingPongBouncedPeerIp = $this->detectSimultaneousIpPingPong($userId, $sig);

        $concurrentPeers = UserAccessDevice::query()
            ->where('user_id', $userId)
            ->where('fingerprint_hash', '!=', $fp)
            ->where('last_seen_at', '>=', $now->copy()->subMinutes(15))
            ->get();

        foreach ($concurrentPeers as $peer) {
            $diffIp = $peer->ip_address !== $sig['ip_address'];
            $sameDeviceProfile = $this->isSameDeviceProfile($peer, $sig);
            $sameIspBucket = $diffIp && $this->isSameIpNetworkBucket((string) $peer->ip_address, (string) $sig['ip_address']);

            $sameSessionDiffIp = ! empty($sig['session_id_hash'])
                && $peer->session_id_hash === $sig['session_id_hash']
                && $diffIp;

            $diffSession = ! empty($sig['session_id_hash'])
                && ! empty($peer->session_id_hash)
                && $peer->session_id_hash !== $sig['session_id_hash'];

            $diffDeviceOs = ! empty($peer->os_name)
                && ! empty($sig['os_name'])
                && $peer->os_name !== $sig['os_name'];

            $isConfirmedPingPongWithPeer = $pingPongBouncedPeerIp !== null
                && ($pingPongBouncedPeerIp === $peer->ip_address || ! $sameIspBucket);

            if ($sameSessionDiffIp) {
                // One-way ISP CGNAT rotation or WiFi->Hotspot switch on the EXACT same browser/OS is NOT a cloned cookie
                // unless the two IPs actively alternate back-and-forth (A -> B -> A ping-pong) or have different device/UA profiles.
                if ($sameDeviceProfile && ! $isConfirmedPingPongWithPeer) {
                    continue;
                }

                $sortedPair = [$peer->ip_address, $sig['ip_address']];
                sort($sortedPair);
                $pairKey = "v3r_mon_clone:{$userId}:" . md5(implode('|', $sortedPair));
                if (! Cache::has($pairKey)) {
                    Cache::put($pairKey, 1, 600);
                    $whySuffix = ! $sameDeviceProfile
                        ? " ({$peer->client_label} vs {$sig['client_label']})"
                        : ' (2 IP aktif bolak-balik bersamaan)';
                    $this->writeEventLog(
                        $userId,
                        $sig,
                        $method,
                        $path,
                        $routeName,
                        'cloned_cookie_sharing',
                        'critical',
                        "Cookie sesi yang SAMA dipakai bersamaan dari 2 IP ({$peer->ip_address} & {$sig['ip_address']}){$whySuffix} — Indikasi kuat Forwarder / Cloned Cookie!",
                        [
                            'peer_ip' => $peer->ip_address,
                            'peer_client' => $peer->client_label,
                            'confirmed_pingpong' => $isConfirmedPingPongWithPeer,
                        ]
                    );
                }
            } elseif ($diffIp || $diffDeviceOs) {
                // Skip one-way CGNAT IP rotation on the same device when session cookie did not diverge
                if ($sameDeviceProfile && ! $diffSession && ($sameIspBucket || ! $isConfirmedPingPongWithPeer)) {
                    continue;
                }
                // Even if session cookie was refreshed on the same laptop during same-ISP CGNAT rotation without ping-pong, skip noise
                if ($sameDeviceProfile && $sameIspBucket && ! $isConfirmedPingPongWithPeer) {
                    continue;
                }

                $sortedFps = [$peer->fingerprint_hash, $fp];
                sort($sortedFps);
                $pairKey = "v3r_mon_share:{$userId}:" . md5(implode('|', $sortedFps));
                if (! Cache::has($pairKey)) {
                    Cache::put($pairKey, 1, 600);
                    $reasonDetail = $diffIp && $diffDeviceOs
                        ? "2 IP & Perangkat berbeda aktif bersamaan ({$peer->client_label} [{$peer->ip_address}] vs {$sig['client_label']} [{$sig['ip_address']}])"
                        : ($diffDeviceOs
                            ? "2 Perangkat berbeda aktif bersamaan ({$peer->client_label} vs {$sig['client_label']})"
                            : "2 Sesi/IP berbeda aktif bersamaan dalam <15m ({$peer->ip_address} vs {$sig['ip_address']})");
                    $this->writeEventLog(
                        $userId,
                        $sig,
                        $method,
                        $path,
                        $routeName,
                        'concurrent_sharing',
                        'critical',
                        "Indikasi Berbagi Akun Live: {$reasonDetail}",
                        [
                            'peer_ip' => $peer->ip_address,
                            'peer_client' => $peer->client_label,
                            'confirmed_pingpong' => $isConfirmedPingPongWithPeer || $diffSession || ! $sameDeviceProfile,
                        ]
                    );
                }
            }
        }

        // Opportunistic log pruning (keep last 30 days)
        if (random_int(1, 200) === 1) {
            UserAccessLog::query()->where('created_at', '<', $now->copy()->subDays(30))->delete();
        }

        // Notify Node.js realtime.js immediately so Admin Monitoring updates live (<50ms) without polling
        RealtimeBridge::notify('monitoring', ['uid' => $userId]);
    }

    private function writeEventLog(
        int $userId,
        array $sig,
        string $method,
        string $path,
        ?string $routeName,
        string $eventType,
        string $severity,
        string $summary,
        array $extraMeta = []
    ): void {
        UserAccessLog::create([
            'user_id' => $userId,
            'event_type' => $eventType,
            'severity' => $severity,
            'ip_address' => $sig['ip_address'],
            'forwarded_chain' => $sig['forwarded_chain'],
            'country_code' => $sig['country_code'],
            'client_kind' => $sig['client_kind'],
            'client_label' => $sig['client_label'],
            'device_type' => $sig['device_type'],
            'method' => $method,
            'path' => substr('/' . ltrim($path, '/'), 0, 250),
            'route_name' => $routeName ? substr($routeName, 0, 115) : null,
            'session_id_hash' => $sig['session_id_hash'],
            'summary' => substr($summary, 0, 250),
            'user_agent' => $sig['user_agent'],
            'meta' => array_merge($sig['header_signals'] ?? [], $extraMeta),
            'created_at' => now(),
        ]);
    }

    /**
     * Builds full Admin Monitoring dashboard payload (Per-User Risk Radar + Live Forensic Event Stream).
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function buildAdminSnapshot(string $displayTz = UserTimezone::DEFAULT_TZ, array $filters = []): array
    {
        $tzMeta = UserTimezone::meta($displayTz);
        $tzName = $tzMeta['tz'];
        $now = now();

        if (! $this->tablesReady()) {
            return [
                'ok' => false,
                'tz_meta' => $tzMeta,
                'now_local' => Carbon::now($tzName)->format('H:i:s'),
                'summary' => [
                    'monitored_users' => 0,
                    'online_15m_users' => 0,
                    'sharing_suspects' => 0,
                    'automated_script_users' => 0,
                    'critical_events_24h' => 0,
                ],
                'users' => [],
                'logs' => [],
            ];
        }

        $since15m = $now->copy()->subMinutes(15);
        $since24h = $now->copy()->subHours(24);
        $since7d = $now->copy()->subDays(7);

        $allUsers = User::query()
            ->select(['id', 'name', 'username', 'email', 'avatar_path', 'role', 'is_admin', 'is_banned', 'ban_reason', 'expired_at'])
            ->get()
            ->keyBy('id');

        $allDevices = UserAccessDevice::query()
            ->orderByDesc('last_seen_at')
            ->get()
            ->groupBy('user_id');

        $recentCriticalByUser = UserAccessLog::query()
            ->where('created_at', '>=', $since7d)
            ->whereIn('event_type', ['concurrent_sharing', 'cloned_cookie_sharing', 'script_detected', 'forwarder_detected'])
            ->select(['id', 'user_id', 'event_type', 'ip_address', 'client_label', 'meta'])
            ->get()
            ->reject(fn (UserAccessLog $lg): bool => $this->isLegacyCgnatFalsePositiveLog($lg))
            ->groupBy('user_id');

        $userSummaries = [];
        $online15mUsers = 0;
        $sharingSuspects = 0;
        $automatedUsersCount = 0;

        foreach ($allUsers as $uid => $u) {
            $uDevices = $allDevices->get($uid, collect());
            $uAlerts = $recentCriticalByUser->get($uid, collect());

            $ips15m = [];
            $liveConcurrencySlots15m = [];
            $ips24h = [];
            $netBuckets24h = [];
            $ipsAll = [];
            $countriesAll = [];
            $os7d = [];
            $devices24hCount = 0;
            $automatedHits = 0;
            $totalHits = 0;
            $apiHits = 0;
            $detectedScripts = [];
            $hasProxyForwarder = false;
            $latestSeen = null;

            foreach ($uDevices as $dev) {
                $totalHits += (int) $dev->total_hits;
                $apiHits += (int) $dev->api_hits;
                $ipsAll[$dev->ip_address] = true;
                if ($dev->country_code) {
                    $countriesAll[$dev->country_code] = true;
                }
                if ($dev->is_proxy_forwarded) {
                    $hasProxyForwarder = true;
                }
                if ($dev->is_automated) {
                    $automatedHits += max(1, (int) $dev->total_hits);
                    $detectedScripts[$dev->client_label] = $dev->client_kind;
                }
                if ($dev->last_seen_at) {
                    if ($latestSeen === null || $dev->last_seen_at->gt($latestSeen)) {
                        $latestSeen = $dev->last_seen_at;
                    }
                    if ($dev->last_seen_at->gte($since15m)) {
                        $ips15m[$dev->ip_address] = true;
                        // Collapse same-ISP (/16) CGNAT rotated IPs on the exact same session & browser/OS into 1 logical live endpoint
                        $slotKey = $dev->is_automated
                            ? 'bot:' . $dev->ip_address . ':' . $dev->client_kind
                            : implode('|', [
                                $this->ipNetworkBucket((string) $dev->ip_address),
                                (string) ($dev->os_name ?? ''),
                                (string) ($dev->browser_name ?? ''),
                                (string) ($dev->session_id_hash ?: $dev->client_label),
                            ]);
                        $liveConcurrencySlots15m[$slotKey] = true;
                    }
                    if ($dev->last_seen_at->gte($since24h)) {
                        $ips24h[$dev->ip_address] = true;
                        $netBuckets24h[$this->ipNetworkBucket((string) $dev->ip_address)] = true;
                        $devices24hCount++;
                    }
                    if ($dev->last_seen_at->gte($since7d) && $dev->os_name && ! $dev->is_automated) {
                        $os7d[$dev->os_name] = true;
                    }
                }
            }

            $concurrentEventsCount = $uAlerts->where('event_type', 'concurrent_sharing')->count();
            $clonedCookieCount = $uAlerts->where('event_type', 'cloned_cookie_sharing')->count();
            $scriptEventsCount = $uAlerts->whereIn('event_type', ['script_detected', 'forwarder_detected'])->count();
            $distinctLiveEndpoints15m = count($liveConcurrencySlots15m);

            $isOnlineNow = count($ips15m) > 0;
            if ($isOnlineNow) {
                $online15mUsers++;
            }

            $riskScore = 0;
            $riskReasons = [];

            if ($automatedHits > 0 || $scriptEventsCount > 0) {
                $riskScore += 65;
                foreach (array_keys($detectedScripts) as $sLabel) {
                    $riskReasons[] = "Script/Bot: {$sLabel}";
                }
                if (empty($detectedScripts)) {
                    $riskReasons[] = 'Terdeteksi Script / Cookie Forwarder';
                }
            }
            if ($clonedCookieCount > 0) {
                $riskScore += 60;
                $riskReasons[] = "Cloned Session Cookie ({$clonedCookieCount}x)";
            }
            if ($distinctLiveEndpoints15m >= 2) {
                $riskScore += 55;
                $riskReasons[] = $distinctLiveEndpoints15m . ' Sesi/Jaringan Aktif Bersamaan (<15m)';
            } elseif ($concurrentEventsCount > 0) {
                $riskScore += 45;
                $riskReasons[] = "Riwayat Akses Bersamaan ({$concurrentEventsCount}x)";
            }
            if (count($os7d) >= 2) {
                $riskScore += 28;
                $riskReasons[] = count($os7d) . ' OS/Perangkat Berbeda (' . implode(' + ', array_slice(array_keys($os7d), 0, 3)) . ')';
            }
            if (count($netBuckets24h) >= 3) {
                $riskScore += 22;
                $riskReasons[] = count($netBuckets24h) . ' Jaringan/ISP Berbeda dalam 24 Jam';
            }
            if (count($countriesAll) >= 2) {
                $riskScore += 20;
                $riskReasons[] = 'Multi-Negara (' . implode(', ', array_keys($countriesAll)) . ')';
            }
            if ($hasProxyForwarder) {
                $riskScore += 12;
                $riskReasons[] = 'Multi-Hop Proxy / Forwarded Header';
            }

            $riskScore = min(100, $riskScore);
            $riskLevel = 'normal';
            if ($automatedHits > 0 || $scriptEventsCount > 0 || $clonedCookieCount > 0 || $distinctLiveEndpoints15m >= 2 || $concurrentEventsCount > 0) {
                $riskLevel = 'critical';
            } elseif ($riskScore >= 25 || count($os7d) >= 2 || count($netBuckets24h) >= 3) {
                $riskLevel = 'warning';
            }

            if ($clonedCookieCount > 0 || $distinctLiveEndpoints15m >= 2 || $concurrentEventsCount > 0 || count($os7d) >= 2) {
                $sharingSuspects++;
            }
            if ($automatedHits > 0 || $scriptEventsCount > 0) {
                $automatedUsersCount++;
            }

            $devicePreviews = [];
            foreach ($uDevices->take(6) as $d) {
                $devicePreviews[] = [
                    'id' => (int) $d->id,
                    'ip_address' => (string) $d->ip_address,
                    'forwarded_chain' => $d->forwarded_chain,
                    'country_code' => $d->country_code,
                    'client_kind' => (string) $d->client_kind,
                    'client_label' => (string) $d->client_label,
                    'device_type' => (string) $d->device_type,
                    'os_name' => $d->os_name,
                    'browser_name' => $d->browser_name,
                    'device_model' => $d->device_model,
                    'is_automated' => (bool) $d->is_automated,
                    'is_proxy_forwarded' => (bool) $d->is_proxy_forwarded,
                    'session_id_hash' => $d->session_id_hash,
                    'last_route' => $d->last_route,
                    'total_hits' => (int) $d->total_hits,
                    'api_hits' => (int) $d->api_hits,
                    'is_online_15m' => $d->last_seen_at ? $d->last_seen_at->gte($since15m) : false,
                    'first_seen_local' => $d->first_seen_at ? $d->first_seen_at->copy()->setTimezone($tzName)->format('d M H:i') : '-',
                    'last_seen_local' => $d->last_seen_at ? $d->last_seen_at->copy()->setTimezone($tzName)->format('d M H:i:s') : '-',
                    'user_agent' => $d->user_agent,
                    'header_signals' => $d->header_signals ?? [],
                ];
            }

            $userSummaries[] = [
                'id' => (int) $u->id,
                'name' => (string) $u->name,
                'username' => (string) ($u->username ?? ''),
                'email' => (string) $u->email,
                'avatar_url' => $u->avatar_url,
                'role' => $u->is_admin ? 'admin' : strtolower((string) ($u->role ?: 'user')),
                'is_admin' => (bool) $u->is_admin,
                'is_banned' => (bool) $u->is_banned,
                'ban_reason' => $u->ban_reason,
                'is_online_15m' => $isOnlineNow,
                'risk_level' => $riskLevel,
                'risk_score' => $riskScore,
                'risk_reasons' => $riskReasons,
                'active_ips_15m' => count($ips15m),
                'unique_ips_24h' => count($ips24h),
                'unique_ips_total' => count($ipsAll),
                'unique_devices_24h' => $devices24hCount,
                'unique_devices_total' => $uDevices->count(),
                'distinct_os_count' => count($os7d),
                'countries' => array_keys($countriesAll),
                'automated_hits' => $automatedHits,
                'total_hits' => $totalHits,
                'api_hits' => $apiHits,
                'last_seen_ts' => $latestSeen ? $latestSeen->getTimestamp() : 0,
                'last_seen_local' => $latestSeen ? $latestSeen->copy()->setTimezone($tzName)->format('Y-m-d H:i:s') : '-',
                'devices' => $devicePreviews,
            ];
        }

        usort($userSummaries, static function (array $a, array $b): int {
            if ($b['risk_score'] !== $a['risk_score']) {
                return $b['risk_score'] <=> $a['risk_score'];
            }
            if ($b['is_online_15m'] !== $a['is_online_15m']) {
                return $b['is_online_15m'] <=> $a['is_online_15m'];
            }
            return $b['last_seen_ts'] <=> $a['last_seen_ts'];
        });

        // Query Detailed Event Stream
        $logsQuery = UserAccessLog::query()->orderByDesc('id');
        if (! empty($filters['user_id'])) {
            $logsQuery->where('user_id', (int) $filters['user_id']);
        }
        $cat = (string) ($filters['category'] ?? 'all');
        if ($cat === 'sharing') {
            $logsQuery->whereIn('event_type', ['concurrent_sharing', 'cloned_cookie_sharing', 'new_device', 'ip_change']);
        } elseif ($cat === 'automated') {
            $logsQuery->whereIn('event_type', ['script_detected', 'forwarder_detected']);
        } elseif ($cat === 'critical') {
            $logsQuery->where('severity', 'critical');
        }

        $rawLogs = $logsQuery->limit(200)->get();
        $formattedLogs = [];
        foreach ($rawLogs as $lg) {
            if ($this->isLegacyCgnatFalsePositiveLog($lg)) {
                continue;
            }
            $u = $allUsers->get($lg->user_id);
            $formattedLogs[] = [
                'id' => (int) $lg->id,
                'user_id' => (int) $lg->user_id,
                'user_name' => $u ? (string) $u->name : "User #{$lg->user_id}",
                'user_username' => $u ? (string) ($u->username ?? '') : '',
                'user_role' => $u ? ($u->is_admin ? 'admin' : strtolower((string) ($u->role ?: 'user'))) : 'user',
                'event_type' => (string) $lg->event_type,
                'severity' => (string) $lg->severity,
                'ip_address' => (string) $lg->ip_address,
                'forwarded_chain' => $lg->forwarded_chain,
                'country_code' => $lg->country_code,
                'client_kind' => (string) $lg->client_kind,
                'client_label' => (string) $lg->client_label,
                'device_type' => (string) $lg->device_type,
                'method' => (string) $lg->method,
                'path' => (string) $lg->path,
                'route_name' => $lg->route_name,
                'session_id_hash' => $lg->session_id_hash,
                'summary' => (string) $lg->summary,
                'user_agent' => $lg->user_agent,
                'meta' => $lg->meta ?? [],
                'time_local' => $lg->created_at ? $lg->created_at->copy()->setTimezone($tzName)->format('Y-m-d H:i:s') : '-',
            ];
            if (count($formattedLogs) >= 180) {
                break;
            }
        }

        $critical24h = UserAccessLog::query()
            ->where('created_at', '>=', $since24h)
            ->where('severity', 'critical')
            ->select(['id', 'event_type', 'ip_address', 'client_label', 'meta'])
            ->get()
            ->reject(fn (UserAccessLog $lg): bool => $this->isLegacyCgnatFalsePositiveLog($lg))
            ->count();

        $monitoredCount = count(array_filter($userSummaries, static fn (array $u): bool => $u['unique_devices_total'] > 0));

        return [
            'ok' => true,
            'tz_meta' => $tzMeta,
            'now_local' => Carbon::now($tzName)->format('H:i:s'),
            'summary' => [
                'monitored_users' => $monitoredCount,
                'online_15m_users' => $online15mUsers,
                'sharing_suspects' => $sharingSuspects,
                'automated_script_users' => $automatedUsersCount,
                'critical_events_24h' => $critical24h,
            ],
            'users' => $userSummaries,
            'logs' => $formattedLogs,
        ];
    }

    /**
     * Detailed forensic drilldown for a single user (all devices + last 200 events).
     */
    public function buildUserForensicDetail(User $targetUser, string $displayTz = UserTimezone::DEFAULT_TZ): array
    {
        $tzMeta = UserTimezone::meta($displayTz);
        $tzName = $tzMeta['tz'];
        $since15m = now()->subMinutes(15);

        $devices = UserAccessDevice::query()
            ->where('user_id', $targetUser->id)
            ->orderByDesc('last_seen_at')
            ->get()
            ->map(static function (UserAccessDevice $d) use ($tzName, $since15m): array {
                return [
                    'id' => (int) $d->id,
                    'ip_address' => (string) $d->ip_address,
                    'forwarded_chain' => $d->forwarded_chain,
                    'country_code' => $d->country_code,
                    'client_kind' => (string) $d->client_kind,
                    'client_label' => (string) $d->client_label,
                    'device_type' => (string) $d->device_type,
                    'os_name' => $d->os_name,
                    'browser_name' => $d->browser_name,
                    'device_model' => $d->device_model,
                    'is_automated' => (bool) $d->is_automated,
                    'is_proxy_forwarded' => (bool) $d->is_proxy_forwarded,
                    'session_id_hash' => $d->session_id_hash,
                    'last_route' => $d->last_route,
                    'last_method' => $d->last_method,
                    'total_hits' => (int) $d->total_hits,
                    'api_hits' => (int) $d->api_hits,
                    'is_online_15m' => $d->last_seen_at ? $d->last_seen_at->gte($since15m) : false,
                    'first_seen_local' => $d->first_seen_at ? $d->first_seen_at->copy()->setTimezone($tzName)->format('Y-m-d H:i:s') : '-',
                    'last_seen_local' => $d->last_seen_at ? $d->last_seen_at->copy()->setTimezone($tzName)->format('Y-m-d H:i:s') : '-',
                    'user_agent' => $d->user_agent,
                    'header_signals' => $d->header_signals ?? [],
                ];
            })
            ->values()
            ->all();

        $logs = UserAccessLog::query()
            ->where('user_id', $targetUser->id)
            ->orderByDesc('id')
            ->limit(220)
            ->get()
            ->reject(fn (UserAccessLog $lg): bool => $this->isLegacyCgnatFalsePositiveLog($lg))
            ->take(200)
            ->map(static function (UserAccessLog $lg) use ($targetUser, $tzName): array {
                return [
                    'id' => (int) $lg->id,
                    'user_id' => (int) $targetUser->id,
                    'user_name' => (string) $targetUser->name,
                    'user_username' => (string) ($targetUser->username ?? ''),
                    'user_role' => $targetUser->is_admin ? 'admin' : strtolower((string) ($targetUser->role ?: 'user')),
                    'event_type' => (string) $lg->event_type,
                    'severity' => (string) $lg->severity,
                    'ip_address' => (string) $lg->ip_address,
                    'forwarded_chain' => $lg->forwarded_chain,
                    'country_code' => $lg->country_code,
                    'client_kind' => (string) $lg->client_kind,
                    'client_label' => (string) $lg->client_label,
                    'device_type' => (string) $lg->device_type,
                    'method' => (string) $lg->method,
                    'path' => (string) $lg->path,
                    'route_name' => $lg->route_name,
                    'session_id_hash' => $lg->session_id_hash,
                    'summary' => (string) $lg->summary,
                    'user_agent' => $lg->user_agent,
                    'meta' => $lg->meta ?? [],
                    'time_local' => $lg->created_at ? $lg->created_at->copy()->setTimezone($tzName)->format('Y-m-d H:i:s') : '-',
                ];
            })
            ->values()
            ->all();

        return [
            'ok' => true,
            'tz_meta' => $tzMeta,
            'user' => [
                'id' => (int) $targetUser->id,
                'name' => (string) $targetUser->name,
                'username' => (string) ($targetUser->username ?? ''),
                'email' => (string) $targetUser->email,
                'role' => $targetUser->is_admin ? 'admin' : strtolower((string) ($targetUser->role ?: 'user')),
                'is_admin' => (bool) $targetUser->is_admin,
                'is_banned' => (bool) $targetUser->is_banned,
                'ban_reason' => $targetUser->ban_reason,
            ],
            'devices' => $devices,
            'logs' => $logs,
        ];
    }

    /**
     * @return array{0: string, 1: string, 2: ?string}
     */
    private function parseOsAndModel(string $ua, string $secChPlatform): array
    {
        $model = null;
        if (preg_match('/Android\s+([\d.]+)(?:;\s*([^;)]+))?/i', $ua, $m)) {
            $ver = $m[1];
            $rawModel = isset($m[2]) ? trim(preg_replace('/\s+Build\/.*$/i', '', $m[2]) ?? '') : '';
            if ($rawModel !== '' && strtoupper($rawModel) !== 'K' && strlen($rawModel) >= 2 && ! str_starts_with(strtolower($rawModel), 'wv')) {
                $model = substr($rawModel, 0, 40);
            }
            return ["Android {$ver}", 'mobile', $model];
        }
        if (preg_match('/iPhone(?:.*OS\s+([\d_]+))?/i', $ua, $m)) {
            $ver = ! empty($m[1]) ? ' ' . str_replace('_', '.', $m[1]) : '';
            return ["iPhone iOS{$ver}", 'mobile', 'iPhone'];
        }
        if (preg_match('/iPad(?:.*OS\s+([\d_]+))?/i', $ua, $m)) {
            $ver = ! empty($m[1]) ? ' ' . str_replace('_', '.', $m[1]) : '';
            return ["iPadOS{$ver}", 'tablet', 'iPad'];
        }
        if (stripos($ua, 'Windows NT 10.0') !== false) {
            return ['Windows 10/11', 'desktop', null];
        }
        if (stripos($ua, 'Windows NT') !== false) {
            return ['Windows', 'desktop', null];
        }
        if (preg_match('/Mac OS X\s*([\d_.]*)/i', $ua, $m)) {
            return ['macOS', 'desktop', 'Mac'];
        }
        if (stripos($ua, 'CrOS') !== false) {
            return ['ChromeOS', 'desktop', null];
        }
        if (stripos($ua, 'Linux') !== false) {
            return ['Linux', 'desktop', null];
        }
        if ($secChPlatform !== '') {
            return [$secChPlatform, 'desktop', null];
        }
        return ['Unknown OS', 'desktop', null];
    }

    private function parseBrowserName(string $ua, string $secChUa): string
    {
        if (stripos($ua, 'Telegram') !== false) {
            return 'Telegram WebView';
        }
        if (stripos($ua, 'WhatsApp') !== false) {
            return 'WhatsApp WebView';
        }
        if (stripos($ua, 'Instagram') !== false) {
            return 'Instagram WebView';
        }
        if (stripos($ua, 'FBAN') !== false || stripos($ua, 'FBAV') !== false) {
            return 'Facebook WebView';
        }
        if (stripos($secChUa, 'Brave') !== false || stripos($ua, 'Brave') !== false) {
            return 'Brave';
        }
        if (preg_match('/EdgA?\/([\d]+)/i', $ua, $m)) {
            return "Edge {$m[1]}";
        }
        if (preg_match('/OPR\/([\d]+)/i', $ua, $m)) {
            return "Opera {$m[1]}";
        }
        if (preg_match('/SamsungBrowser\/([\d.]+)/i', $ua, $m)) {
            return "Samsung Browser {$m[1]}";
        }
        if (preg_match('/Firefox\/([\d]+)/i', $ua, $m) || preg_match('/FxiOS\/([\d]+)/i', $ua, $m)) {
            return "Firefox {$m[1]}";
        }
        if (preg_match('/CriOS\/([\d]+)/i', $ua, $m)) {
            return "Chrome iOS {$m[1]}";
        }
        if (preg_match('/Chrome\/([\d]+)/i', $ua, $m)) {
            return "Chrome {$m[1]}";
        }
        if (preg_match('/Version\/([\d.]+).*Safari/i', $ua, $m)) {
            return "Safari {$m[1]}";
        }
        if (stripos($ua, 'Safari') !== false) {
            return 'Safari';
        }
        return 'Web Browser';
    }

    /**
     * Groups IPs by ISP carrier block (/16 for IPv4, /48 for IPv6) to recognize mobile/ISP CGNAT IP rotation
     * (e.g. XL/Smartfren 140.213.15.221 -> 140.213.0.96, Telkomsel 114.122.x.x, Indosat 114.4.x.x).
     */
    private function ipNetworkBucket(string $ip): string
    {
        $ip = trim($ip);
        if ($ip === '') {
            return 'unknown';
        }
        if (str_contains($ip, '.')) {
            $parts = explode('.', $ip);
            if (count($parts) === 4) {
                return 'v4:' . $parts[0] . '.' . $parts[1];
            }
        }
        if (str_contains($ip, ':')) {
            $bin = @inet_pton($ip);
            if ($bin !== false && strlen($bin) === 16) {
                return 'v6:' . bin2hex(substr($bin, 0, 6));
            }
            $parts = explode(':', $ip);
            return 'v6:' . implode(':', array_slice($parts, 0, 3));
        }
        return 'raw:' . $ip;
    }

    private function isSameIpNetworkBucket(string $ipA, string $ipB): bool
    {
        if ($ipA === '' || $ipB === '') {
            return false;
        }
        return $this->ipNetworkBucket($ipA) === $this->ipNetworkBucket($ipB);
    }

    private function isSameDeviceProfile(UserAccessDevice $peer, array $sig): bool
    {
        if ($peer->is_automated || ! empty($sig['is_automated'])) {
            return false;
        }
        if ($peer->client_kind !== ($sig['client_kind'] ?? '') || $peer->device_type !== ($sig['device_type'] ?? '')) {
            return false;
        }
        if (($peer->os_name ?? '') !== ($sig['os_name'] ?? '') || ($peer->browser_name ?? '') !== ($sig['browser_name'] ?? '')) {
            return false;
        }
        if (($peer->device_model ?? '') !== ($sig['device_model'] ?? '')) {
            return false;
        }
        $peerUaCore = substr(strtolower((string) $peer->user_agent), 0, 180);
        $curUaCore = substr(strtolower((string) ($sig['user_agent'] ?? '')), 0, 180);
        return $peerUaCore === $curUaCore;
    }

    /**
     * Distinguishes sequential one-way IP handover (CGNAT rotation A -> B -> C)
     * from true simultaneous 2-machine usage (back-and-forth ping-pong A -> B -> A within 180s).
     * Returns the peer IP that bounced back-and-forth if simultaneous overlap is confirmed, or null otherwise.
     */
    private function detectSimultaneousIpPingPong(int $userId, array $sig): ?string
    {
        $curIp = (string) ($sig['ip_address'] ?? '');
        if ($curIp === '') {
            return null;
        }

        $trackToken = ! empty($sig['session_id_hash'])
            ? 'sid:' . $sig['session_id_hash']
            : 'ua:' . substr(md5(($sig['os_name'] ?? '') . '|' . ($sig['browser_name'] ?? '') . '|' . substr((string) ($sig['user_agent'] ?? ''), 0, 160)), 0, 16);

        $cacheKey = "v3r_mon_pingpong:{$userId}:{$trackToken}";
        $nowTs = time();
        $state = Cache::get($cacheKey);

        if (! is_array($state) || empty($state['last_ip'])) {
            Cache::put($cacheKey, [
                'last_ip' => $curIp,
                'history' => [$curIp => $nowTs],
                'bounces' => 0,
                'last_peer_ip' => null,
            ], 240);
            return null;
        }

        $lastIp = (string) $state['last_ip'];
        $history = is_array($state['history'] ?? null) ? $state['history'] : [];
        // Prune IPs older than 180s
        foreach ($history as $hIp => $ts) {
            if (($nowTs - (int) $ts) > 180) {
                unset($history[$hIp]);
            }
        }

        $bounces = (int) ($state['bounces'] ?? 0);
        $bouncedPeer = null;

        if ($curIp !== $lastIp) {
            // Did we ALREADY see $curIp recently (<180s) BEFORE switching to $lastIp?
            // That means sequence was: $curIp -> $lastIp -> $curIp (A -> B -> A ping-pong!)
            if (isset($history[$curIp])) {
                $bounces++;
                $sameIsp = $this->isSameIpNetworkBucket($curIp, $lastIp);
                // Different ISP ping-pong confirms on 1st bounce (A->B->A); same-ISP CGNAT dual-socket requires >= 2 bounces (A->B->A->B)
                $threshold = $sameIsp ? 2 : 1;
                if ($bounces >= $threshold) {
                    $bouncedPeer = $lastIp;
                }
            }
            $state['last_peer_ip'] = $lastIp;
            $state['last_ip'] = $curIp;
        }

        $history[$curIp] = $nowTs;
        $state['history'] = $history;
        $state['bounces'] = $bounces;
        Cache::put($cacheKey, $state, 240);

        return $bouncedPeer;
    }

    /**
     * Suppresses historical pre-fix false-positive cloned_cookie_sharing / concurrent_sharing records
     * that were caused by 1-way same-ISP (/16) CGNAT IP rotation on an identical browser/OS.
     */
    private function isLegacyCgnatFalsePositiveLog(UserAccessLog $lg): bool
    {
        if (! in_array($lg->event_type, ['cloned_cookie_sharing', 'concurrent_sharing'], true)) {
            return false;
        }
        $meta = is_array($lg->meta) ? $lg->meta : [];
        if (! empty($meta['confirmed_pingpong'])) {
            return false;
        }
        $peerIp = trim((string) ($meta['peer_ip'] ?? ''));
        $peerClient = trim((string) ($meta['peer_client'] ?? ''));
        if ($peerIp === '' || $peerClient === '') {
            return false;
        }
        return $peerClient === trim((string) $lg->client_label)
            && $this->isSameIpNetworkBucket($peerIp, (string) $lg->ip_address);
    }
}
