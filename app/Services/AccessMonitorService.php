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
use Symfony\Component\HttpFoundation\IpUtils;

class AccessMonitorService
{
    private const TRUSTED_PROXY_CIDRS = [
        '127.0.0.1',
        '::1',
        '10.0.0.0/8',
        '172.16.0.0/12',
        '192.168.0.0/16',
        // Official Cloudflare IPv4 & IPv6 edge CIDR blocks
        '173.245.48.0/20',
        '103.21.244.0/22',
        '103.22.200.0/22',
        '103.31.4.0/22',
        '141.101.64.0/18',
        '108.162.192.0/18',
        '190.93.240.0/20',
        '188.114.96.0/20',
        '197.234.240.0/22',
        '198.41.128.0/17',
        '162.158.0.0/15',
        '104.16.0.0/13',
        '104.24.0.0/14',
        '172.64.0.0/13',
        '131.0.72.0/22',
        '2400:cb00::/32',
        '2606:4700::/32',
        '2803:f800::/32',
        '2405:b500::/32',
        '2405:8100::/32',
        '2a06:98c0::/29',
        '2c0f:f248::/32',
    ];

    private function isTrustedProxyIp(string $ip): bool
    {
        if ($ip === '' || ! filter_var($ip, FILTER_VALIDATE_IP)) {
            return false;
        }
        $envProxies = trim((string) env('TRUSTED_PROXIES', ''));
        if ($envProxies === '*') {
            return true;
        }
        $cidrs = $envProxies !== ''
            ? array_values(array_filter(array_map('trim', explode(',', $envProxies))))
            : self::TRUSTED_PROXY_CIDRS;

        return IpUtils::checkIp($ip, $cidrs);
    }

    /**
     * Parses compact client hardware & integrity header (`X-V3R-HW`).
     *
     * @return array{hw_id:?string, hw_summary:?string, screen:?string, tz:?string, webdriver:bool, framed:bool, client_host:?string}
     */
    private function parseClientHardwareHeader(string $rawHeader): array
    {
        $default = [
            'hw_id' => null,
            'hw_summary' => null,
            'screen' => null,
            'tz' => null,
            'webdriver' => false,
            'framed' => false,
            'client_host' => null,
        ];
        $trimmed = trim($rawHeader);
        if ($trimmed === '' || strlen($trimmed) > 600 || $trimmed[0] !== '{') {
            return $default;
        }
        $decoded = json_decode($trimmed, true);
        if (! is_array($decoded)) {
            return $default;
        }

        $hwId = preg_replace('/[^a-f0-9]/i', '', (string) ($decoded['hw'] ?? '')) ?? '';
        $hwId = strlen($hwId) >= 6 ? substr(strtolower($hwId), 0, 16) : null;

        $screen = preg_replace('/[^0-9x.@]/i', '', (string) ($decoded['sc'] ?? '')) ?? '';
        $screen = ($screen !== '' && $screen !== '0x0') ? substr($screen, 0, 24) : null;

        $cores = max(0, min(256, (int) ($decoded['c'] ?? 0)));
        $mem = max(0, min(512, (float) ($decoded['m'] ?? 0)));
        $gpu = trim((string) (preg_replace('/[^a-zA-Z0-9 _\/-]/', '', (string) ($decoded['g'] ?? '')) ?? ''));
        $gpu = $gpu !== '' ? substr($gpu, 0, 36) : null;

        $tz = trim((string) (preg_replace('/[^a-zA-Z0-9_\/+-]/', '', (string) ($decoded['tz'] ?? '')) ?? ''));
        $tz = $tz !== '' ? substr($tz, 0, 40) : null;

        $clientHost = strtolower(trim((string) ($decoded['h'] ?? '')));
        $clientHost = preg_match('/^[a-z0-9.-]+(?::\d{1,5})?$/', $clientHost) ? substr($clientHost, 0, 80) : null;

        $parts = [];
        if ($screen) {
            $parts[] = $screen;
        }
        if ($cores > 0 || $mem > 0) {
            $cm = $cores > 0 ? "{$cores}C" : '';
            if ($mem > 0) {
                $cm .= ($cm !== '' ? '/' : '') . "{$mem}GB";
            }
            $parts[] = $cm;
        }
        if ($gpu) {
            $parts[] = $gpu;
        }
        if ($tz) {
            $parts[] = $tz;
        }

        return [
            'hw_id' => $hwId,
            'hw_summary' => ! empty($parts) ? substr(implode(' • ', $parts), 0, 140) : null,
            'screen' => $screen,
            'tz' => $tz,
            'webdriver' => ! empty($decoded['wd']),
            'framed' => ! empty($decoded['fr']),
            'client_host' => $clientHost,
        ];
    }

    /**
     * Detects Web Clones, Reverse-Proxy Phishing Mirrors, Cross-Origin API Hijacking, and Unauthorized Iframes.
     *
     * @return array{is_clone:bool, reason:?string, clone_domain:?string}
     */
    private function detectWebCloneSignals(
        Request $request,
        bool $isApiEndpoint,
        string $origin,
        string $referer,
        string $secFetchSite,
        string $secFetchDest,
        array $hwInfo
    ): array {
        $allowedHosts = ['localhost', '127.0.0.1'];
        $appUrlHost = strtolower((string) parse_url((string) config('app.url', ''), PHP_URL_HOST));
        if ($appUrlHost !== '') {
            $allowedHosts[] = $appUrlHost;
            $allowedHosts[] = preg_replace('/^www\./', '', $appUrlHost) ?: $appUrlHost;
            $allowedHosts[] = 'www.' . (preg_replace('/^www\./', '', $appUrlHost) ?: $appUrlHost);
        }
        $reqHost = strtolower(trim((string) $request->getHost()));
        if ($reqHost !== '' && preg_match('/^[a-z0-9.-]+$/', $reqHost)) {
            $allowedHosts[] = $reqHost;
            $baseReq = preg_replace('/^www\./', '', $reqHost) ?: $reqHost;
            $allowedHosts[] = $baseReq;
            $allowedHosts[] = 'www.' . $baseReq;
        }
        $allowedHosts = array_values(array_unique(array_filter($allowedHosts)));

        // 1) Unauthorized iframe / wrapper embedding
        if (! empty($hwInfo['framed']) || in_array($secFetchDest, ['iframe', 'frame', 'embed', 'object'], true)) {
            $refHost = strtolower((string) parse_url($referer, PHP_URL_HOST));
            return [
                'is_clone' => true,
                'reason' => 'Website V3RNET dibungkus di dalam Iframe / Web Wrapper eksternal' . ($refHost ? " ({$refHost})" : ''),
                'clone_domain' => $refHost ?: 'iframe-wrapper',
            ];
        }

        // 2) Foreign Origin header on XHR/POST/API
        if ($origin !== '' && strtolower($origin) !== 'null') {
            $originHost = strtolower((string) parse_url($origin, PHP_URL_HOST));
            if ($originHost !== '' && ! in_array($originHost, $allowedHosts, true)) {
                return [
                    'is_clone' => true,
                    'reason' => "Request lintas-domain dari Web Clone / Domain Asing (Origin: {$originHost})",
                    'clone_domain' => $originHost,
                ];
            }
        }

        // 3) Foreign Referer or Sec-Fetch-Site: cross-site on internal /v3rnet/api/* or non-GET mutations
        $method = strtoupper($request->method());
        if ($isApiEndpoint || ! in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
            if ($referer !== '') {
                $refHost = strtolower((string) parse_url($referer, PHP_URL_HOST));
                if ($refHost !== '' && ! in_array($refHost, $allowedHosts, true)) {
                    return [
                        'is_clone' => true,
                        'reason' => "API / Aksi dipanggil dari halaman Web Clone / Mirror eksternal (Referer: {$refHost})",
                        'clone_domain' => $refHost,
                    ];
                }
            }
            if ($isApiEndpoint && $secFetchSite === 'cross-site') {
                return [
                    'is_clone' => true,
                    'reason' => 'Browser melaporkan pemanggilan API lintas-situs (Sec-Fetch-Site: cross-site / Clone Mirror)',
                    'clone_domain' => 'cross-site-api',
                ];
            }
        }

        // 4) Reverse-Proxy Clone Domain (victim opened evil-clone.xyz which proxies HTML/JS to V3RNET)
        if (! empty($hwInfo['client_host'])) {
            $clientHostname = strtolower((string) preg_replace('/:\d+$/', '', $hwInfo['client_host']));
            if ($clientHostname !== '' && ! in_array($clientHostname, $allowedHosts, true)) {
                return [
                    'is_clone' => true,
                    'reason' => "Terdeteksi Reverse-Proxy Web Clone! Browser membuka domain '{$clientHostname}'",
                    'clone_domain' => $clientHostname,
                ];
            }
        }

        // 5) Unauthorized Cloudflare Worker proxy mirror
        $cfWorker = strtolower(trim((string) $request->header('CF-Worker', '')));
        if ($cfWorker !== '' && ! in_array($cfWorker, $allowedHosts, true)) {
            return [
                'is_clone' => true,
                'reason' => "Traffic diproksi melalui Cloudflare Worker pihak ketiga ({$cfWorker})",
                'clone_domain' => $cfWorker,
            ];
        }

        return ['is_clone' => false, 'reason' => null, 'clone_domain' => null];
    }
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
        $remoteAddr = trim((string) $request->server('REMOTE_ADDR', ''));
        $fallbackIp = trim((string) $request->ip()) ?: ($remoteAddr ?: '0.0.0.0');
        $isTrustedProxy = $remoteAddr === '' || $this->isTrustedProxyIp($remoteAddr);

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

        $isHeaderSpoofed = false;
        $primaryIp = $fallbackIp;
        if ($isTrustedProxy) {
            if ($cfIp !== '' && filter_var($cfIp, FILTER_VALIDATE_IP)) {
                $primaryIp = $cfIp;
            } elseif (! empty($xffUnique)) {
                $primaryIp = $xffUnique[0];
            } elseif ($realIp !== '' && filter_var($realIp, FILTER_VALIDATE_IP)) {
                $primaryIp = $realIp;
            }
        } else {
            $primaryIp = ($remoteAddr !== '' && filter_var($remoteAddr, FILTER_VALIDATE_IP))
                ? $remoteAddr
                : $fallbackIp;
            if (
                ($cfIp !== '' && $cfIp !== $primaryIp) ||
                (! empty($xffUnique) && $xffUnique[0] !== $primaryIp) ||
                ($realIp !== '' && $realIp !== $primaryIp)
            ) {
                $isHeaderSpoofed = true;
            }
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
        if ($isHeaderSpoofed && $remoteAddr !== '') {
            $chainParts[] = "SPOOF_FROM:{$remoteAddr}";
        }
        $forwardedChain = ! empty($chainParts) ? substr(implode(' | ', $chainParts), 0, 500) : null;

        // Proxy / Multi-hop detection (ignoring single standard Cloudflare/Nginx reverse proxy hop)
        $publicXffCount = count(array_filter(
            $xffUnique,
            static fn (string $ip): bool => (bool) filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)
        ));
        $isProxyForwarded = $viaRaw !== '' || $forwardedRaw !== '' || $publicXffCount >= 2 || $isHeaderSpoofed;

        // Country Code from trusted CDN headers or cached GeoIP (never trust spoofed CF-IPCountry from untrusted peers)
        $countryCode = null;
        if ($isTrustedProxy) {
            foreach (['CF-IPCountry', 'X-Country-Code', 'X-Vercel-IP-Country', 'GeoIP-Country-Code'] as $hName) {
                $cc = strtoupper(trim((string) $request->header($hName, '')));
                if (preg_match('/^[A-Z]{2}$/', $cc) && ! in_array($cc, ['XX', 'T1'], true)) {
                    $countryCode = $cc;
                    break;
                }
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
        $secFetchDest = strtolower(trim((string) $request->header('Sec-Fetch-Dest', '')));
        $acceptLang = substr(trim((string) $request->header('Accept-Language', '')), 0, 80);
        $xRequestedWith = trim((string) $request->header('X-Requested-With', ''));
        $xInertia = trim((string) $request->header('X-Inertia', ''));
        $referer = substr(trim((string) $request->header('Referer', '')), 0, 140);
        $origin = substr(trim((string) $request->header('Origin', '')), 0, 100);
        $hwInfo = $this->parseClientHardwareHeader((string) $request->header('X-V3R-HW', ''));
        $cloneInfo = $this->detectWebCloneSignals(
            $request,
            $isApiEndpoint,
            $origin,
            $referer,
            $secFetchSite,
            $secFetchDest,
            $hwInfo
        );

        $headerSignals = array_filter([
            'sec_ch_ua' => $secChUa ?: null,
            'sec_ch_platform' => $secChPlatform ?: null,
            'sec_fetch_mode' => $secFetchMode ?: null,
            'sec_fetch_site' => $secFetchSite ?: null,
            'sec_fetch_dest' => $secFetchDest ?: null,
            'accept_lang' => $acceptLang ?: null,
            'x_req_with' => $xRequestedWith ?: null,
            'x_inertia' => $xInertia ?: null,
            'origin' => $origin ?: null,
            'referer' => $referer ?: null,
            'via' => $viaRaw ?: null,
            'hw_id' => $hwInfo['hw_id'],
            'hw_summary' => $hwInfo['hw_summary'],
            'hw_tz' => $hwInfo['tz'],
            'client_host' => $hwInfo['client_host'],
            'clone_domain' => $cloneInfo['clone_domain'],
            'spoofed_proxy' => $isHeaderSpoofed ? '1' : null,
        ]);

        // Classify Client Runtime / Script / Forwarder / Web Clone vs Real Browser
        $clientKind = 'browser';
        $clientLabel = 'Browser';
        $deviceType = 'desktop';
        $browserName = null;
        $osName = null;
        $deviceModel = null;
        $isAutomated = false;

        if ($cloneInfo['is_clone']) {
            [$osName, $deviceType, $deviceModel] = $this->parseOsAndModel($ua, $secChPlatform);
            $browserName = $this->parseBrowserName($ua, $secChUa);
            $clientKind = 'web_clone';
            $clientLabel = 'Web Clone / Proxy Mirror (' . ($cloneInfo['clone_domain'] ?: 'External') . ')';
            $isAutomated = true;
        } elseif ($ua === '' || strlen($ua) < 10) {
            $clientKind = 'cookie_forwarder';
            $clientLabel = 'Script / Forwarder (Tanpa User-Agent)';
            $deviceType = 'bot_script';
            $browserName = 'Empty UA';
            $osName = 'Script Runtime';
            $isAutomated = true;
        } elseif (preg_match('/(python-requests|python-urllib|python-httpx|aiohttp|httpx|urllib3|pycurl|curl_cffi|tls-client|scrapy|telethon|pyrogram|python\/[\d.]+)/i', $ua, $m)) {
            $lib = strtolower($m[1]);
            $clientKind = 'python';
            $clientLabel = 'Python Script (' . $m[1] . ')';
            if (str_contains($lib, 'aiohttp')) {
                $clientLabel = 'Python Async (aiohttp)';
            } elseif (str_contains($lib, 'httpx')) {
                $clientLabel = 'Python Bot (httpx)';
            } elseif (str_contains($lib, 'curl_cffi') || str_contains($lib, 'tls-client')) {
                $clientLabel = 'TLS-Spoof Bot (' . $m[1] . ')';
            } elseif (str_contains($lib, 'python-requests')) {
                $clientLabel = 'Python Requests';
            }
            $deviceType = 'bot_script';
            $browserName = 'Python';
            $osName = 'Python Runtime';
            $isAutomated = true;
        } elseif (preg_match('/(node-fetch|undici|axios\/[\d.]+|got\s*\(|superagent|jsdom|node\/v?[\d.]+|nodejs|bun\/[\d.]+|deno\/[\d.]+)/i', $ua, $m)) {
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
        } elseif (preg_match('/(headlesschrome|phantomjs|slimerjs|playwright|puppeteer|selenium|webdriver|cypress|electron\/[\d.]+|cefsharp)/i', $ua, $m)) {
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

            if ($hwInfo['webdriver']) {
                $clientKind = 'headless_bot';
                $clientLabel = 'Stealth WebDriver / Headless GPU (' . ($browserName ?: 'Browser') . ')';
                $deviceType = 'bot_script';
                $isAutomated = true;
            } else {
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

        // For real browsers with an encrypted HttpOnly session cookie, group by (SID + Client + OS Family + Browser + Model + Country)
        // so Dual-Stack IPv4/IPv6 Happy Eyeballs & Multi-Pool ISP CGNAT (e.g. XL 112.215 + 140.213) never spawn fake duplicate devices!
        $osFamily = $this->normalizeOsFamily($osName);
        if (! $isAutomated && $sessionHash !== null && $sessionHash !== '') {
            $fpSeed = implode('|', [
                'sid:' . $sessionHash,
                $clientKind,
                $osFamily,
                $browserName ?? '',
                $deviceModel ?? '',
                $countryCode ?? '',
            ]);
        } else {
            $fpSeed = implode('|', [
                $primaryIp,
                $clientKind,
                $osFamily,
                $browserName ?? '',
                $deviceModel ?? '',
                substr($uaLower, 0, 180),
            ]);
        }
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
            'is_header_spoofed' => $isHeaderSpoofed,
            'is_web_clone' => (bool) $cloneInfo['is_clone'],
            'clone_reason' => $cloneInfo['reason'],
            'clone_domain' => $cloneInfo['clone_domain'],
            'hw_id' => $hwInfo['hw_id'],
            'hw_summary' => $hwInfo['hw_summary'],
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
        $isWhitelisted = $this->isUserWhitelisted($user);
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

            if (! $sig['is_automated'] && ! $isWhitelisted) {
                $curOsFam = $this->normalizeOsFamily($sig['os_name']);
                $hadOtherIp = $recentDevices->contains(fn (UserAccessDevice $d): bool => $d->ip_address !== $sig['ip_address']);
                $hadOtherOs = $recentDevices->contains(
                    fn (UserAccessDevice $d): bool => ! empty($d->os_name)
                        && ! empty($sig['os_name'])
                        && $this->normalizeOsFamily($d->os_name) !== $curOsFam
                );

                if ($recentDevices->isEmpty()) {
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'new_device', 'info', "Perangkat pertama terdaftar: {$sig['client_label']} ({$sig['ip_address']})");
                } elseif ($hadOtherOs) {
                    $prevOs = (string) ($recentDevices->first(fn (UserAccessDevice $d): bool => $this->normalizeOsFamily($d->os_name) !== $curOsFam)?->os_name ?? 'Perangkat Lain');
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'new_device', 'info', "Perangkat/OS tambahan terdeteksi: {$sig['client_label']} (sebelumnya {$prevOs})");
                } elseif ($hadOtherIp) {
                    $prevIp = (string) ($recentDevices->first()?->ip_address ?? '-');
                    $sameIspCgnat = $prevIp !== '-' && ($this->isSameIpNetworkBucket($prevIp, (string) $sig['ip_address']) || $this->isDualStackPair($prevIp, (string) $sig['ip_address']));
                    $ipMsg = $sameIspCgnat
                        ? "Rotasi IP Dual-Stack/CGNAT {$sig['ip_address']} (sebelumnya {$prevIp}) • {$sig['client_label']}"
                        : "Akses dari IP baru {$sig['ip_address']} (sebelumnya {$prevIp}) • {$sig['client_label']}";
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'ip_change', 'info', $ipMsg);
                } else {
                    $this->writeEventLog($userId, $sig, $method, $path, $routeName, 'new_device', 'info', "Sesi browser baru: {$sig['client_label']} ({$sig['ip_address']})");
                }
            }
        } else {
            $mergedSignals = is_array($existingDevice->header_signals) ? $existingDevice->header_signals : [];
            if (! empty($sig['header_signals'])) {
                $mergedSignals = array_merge($mergedSignals, $sig['header_signals']);
            }
            if ($existingDevice->ip_address && $existingDevice->ip_address !== $sig['ip_address']) {
                $recentIps = is_array($mergedSignals['recent_ips'] ?? null) ? $mergedSignals['recent_ips'] : [];
                array_unshift($recentIps, $existingDevice->ip_address);
                $recentIps = array_slice(array_values(array_unique(array_filter($recentIps, fn ($x) => $x !== $sig['ip_address']))), 0, 5);
                $mergedSignals['recent_ips'] = $recentIps;
            }
            $existingDevice->ip_address = $sig['ip_address'];
            $existingDevice->forwarded_chain = $sig['forwarded_chain'] ?: $existingDevice->forwarded_chain;
            $existingDevice->country_code = $sig['country_code'] ?: $existingDevice->country_code;
            $existingDevice->header_signals = $mergedSignals;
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

        // Whitelisted accounts are silently tracked at device level (inspectable in Whitelist tab) without emitting log alerts
        if ($isWhitelisted) {
            return;
        }

        // 0) CRITICAL: Proxy / IP Header Spoofing Detection
        if (! empty($sig['is_header_spoofed'])) {
            $spoofDedupKey = "v3r_mon_spoof:{$userId}:{$sig['ip_address']}";
            if (! Cache::has($spoofDedupKey)) {
                Cache::put($spoofDedupKey, 1, 180);
                $this->writeEventLog(
                    $userId,
                    $sig,
                    $method,
                    $path,
                    $routeName,
                    'header_spoofing',
                    'critical',
                    "Percobaan Spoofing IP/Header Proxy dari koneksi langsung {$sig['ip_address']} ({$sig['forwarded_chain']})"
                );
            }
        }

        // 1A) CRITICAL: Web Clone / Reverse-Proxy Mirror / Unauthorized Iframe Detection
        if (! empty($sig['is_web_clone'])) {
            $cloneDomain = (string) ($sig['clone_domain'] ?: 'external');
            $cloneDedupKey = "v3r_mon_webclone:{$userId}:" . md5($cloneDomain . '|' . $sig['ip_address']);
            if (! Cache::has($cloneDedupKey)) {
                Cache::put($cloneDedupKey, 1, 180);
                $reasonTxt = (string) ($sig['clone_reason'] ?: "Terdeteksi akses melalui Web Clone / Mirror ({$cloneDomain})");
                $this->writeEventLog(
                    $userId,
                    $sig,
                    $method,
                    $path,
                    $routeName,
                    'web_clone_detected',
                    'critical',
                    "{$reasonTxt} pada /{$path}",
                    ['clone_domain' => $cloneDomain]
                );
            }
        }

        // 1B) CRITICAL: Python / Node.js / cURL / Headless / Cookie Forwarder Detection
        if ($sig['is_automated'] && empty($sig['is_web_clone'])) {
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

        // 1C) Machine-Gun Gacha Velocity Detection (>= 28 /v3rnet/api/getnum calls within 60s)
        if ($routeName === 'v3rnet.api.getnum') {
            $velKey = "v3r_mon_vel_getnum:{$userId}";
            $nowTs = time();
            $timestamps = Cache::get($velKey);
            $timestamps = is_array($timestamps)
                ? array_values(array_filter($timestamps, static fn ($t): bool => ($nowTs - (int) $t) <= 60))
                : [];
            $timestamps[] = $nowTs;
            Cache::put($velKey, $timestamps, 70);

            if (count($timestamps) >= 28 && ! Cache::has("v3r_mon_vel_alert:{$userId}")) {
                Cache::put("v3r_mon_vel_alert:{$userId}", 1, 180);
                $cntReq = count($timestamps);
                $this->writeEventLog(
                    $userId,
                    $sig,
                    $method,
                    $path,
                    $routeName,
                    'bot_velocity',
                    'critical',
                    "Kecepatan Gacha Tidak Wajar ({$cntReq} req/60d) pada /{$path} — Indikasi Bot Auto-Click / Script Massal!",
                    ['requests_60s' => $cntReq]
                );
            }
        }

        // 1D) Simultaneous IP Ping-Pong on Same Session Cookie (A -> B -> A within 180s)
        $bouncedPeerIp = $this->detectSimultaneousIpPingPong($userId, $sig);
        if (
            $bouncedPeerIp !== null &&
            $bouncedPeerIp !== $sig['ip_address'] &&
            ! $this->isDualStackPair($bouncedPeerIp, (string) $sig['ip_address']) &&
            ! $this->isSameHomeWifiNetwork($bouncedPeerIp, (string) $sig['ip_address'])
        ) {
            $ppDedupKey = "v3r_mon_pp_alert:{$userId}:" . md5($bouncedPeerIp . '|' . $sig['ip_address']);
            if (! Cache::has($ppDedupKey)) {
                Cache::put($ppDedupKey, 1, 480);
                $this->writeEventLog(
                    $userId,
                    $sig,
                    $method,
                    $path,
                    $routeName,
                    'cloned_cookie_sharing',
                    'critical',
                    "Sesi yang SAMA aktif bolak-balik (Ping-Pong <3m) antara IP {$bouncedPeerIp} ↔ {$sig['ip_address']} — Indikasi Kuat Cookie Share / 2 Orang Bersamaan!",
                    [
                        'peer_ip' => $bouncedPeerIp,
                        'peer_client' => $sig['client_label'],
                        'true_clone_divergence' => true,
                        'ping_pong' => true,
                    ]
                );
            }
        }

        // 2) Concurrent Account Sharing / Cloned Session Cookie Detection (Hardware Signature + Dual-Stack + Home WiFi aware)
        $concurrentPeers = UserAccessDevice::query()
            ->where('user_id', $userId)
            ->where('fingerprint_hash', '!=', $fp)
            ->where('last_seen_at', '>=', $now->copy()->subMinutes(15))
            ->get();

        // Count distinct logical sessions currently live (<15m) including current request
        $liveLogicalKeys = [
            $this->logicalDeviceSlotKeyFromSig($sig) => true,
        ];
        $liveCountries = [];
        if (! empty($sig['country_code'])) {
            $liveCountries[$sig['country_code']] = true;
        }
        foreach ($concurrentPeers as $pItem) {
            $liveLogicalKeys[$this->logicalDeviceSlotKey($pItem)] = true;
            if (! empty($pItem->country_code)) {
                $liveCountries[$pItem->country_code] = true;
            }
        }
        $totalLiveSessionsCount = count($liveLogicalKeys);
        $isCrossCountryLive = count($liveCountries) >= 2;
        $curHwId = $sig['hw_id'] ?? null;

        foreach ($concurrentPeers as $peer) {
            $diffIp = $peer->ip_address !== $sig['ip_address'];
            $sameHomeWifi = ! $diffIp || $this->isSameHomeWifiNetwork((string) $peer->ip_address, (string) $sig['ip_address']);
            $peerOsFam = $this->normalizeOsFamily($peer->os_name);
            $curOsFam = $this->normalizeOsFamily($sig['os_name']);
            $diffOsFamily = $peerOsFam !== '' && $curOsFam !== '' && $peerOsFam !== $curOsFam;
            $diffBrowser = ($peer->browser_name ?? '') !== ($sig['browser_name'] ?? '');
            $diffExplicitModel = ! empty($peer->device_model)
                && ! empty($sig['device_model'])
                && $peer->device_model !== $sig['device_model'];
            $diffCountry = ! empty($peer->country_code)
                && ! empty($sig['country_code'])
                && $peer->country_code !== $sig['country_code'];
            $involvedBot = (bool) $peer->is_automated || (bool) $sig['is_automated'];

            $peerSignals = is_array($peer->header_signals) ? $peer->header_signals : [];
            $peerHwId = ! empty($peerSignals['hw_id']) ? (string) $peerSignals['hw_id'] : null;
            $diffHardware = $curHwId !== null && $peerHwId !== null && $curHwId !== $peerHwId;
            $sameDeviceClass = $peer->device_type === $sig['device_type'] && in_array($sig['device_type'], ['desktop', 'mobile'], true);

            $sameSession = ! empty($sig['session_id_hash'])
                && $peer->session_id_hash === $sig['session_id_hash'];

            if ($sameSession) {
                $isTrueClonedCookie = $involvedBot || $diffCountry || $diffOsFamily || $diffBrowser || $diffExplicitModel || ($diffIp && $diffHardware);
                if (! $isTrueClonedCookie) {
                    continue;
                }

                $sortedFps = [$peer->fingerprint_hash, $fp];
                sort($sortedFps);
                $pairKey = "v3r_mon_clone:{$userId}:" . md5(implode('|', $sortedFps));
                if (! Cache::has($pairKey)) {
                    Cache::put($pairKey, 1, 600);
                    $hwNote = $diffHardware ? ' [Hardware Berbeda Terkonfirmasi]' : '';
                    $this->writeEventLog(
                        $userId,
                        $sig,
                        $method,
                        $path,
                        $routeName,
                        'cloned_cookie_sharing',
                        'critical',
                        "Cookie sesi yang SAMA dipakai di mesin/negara berbeda{$hwNote} ({$peer->client_label} [{$peer->ip_address}] vs {$sig['client_label']} [{$sig['ip_address']}]) — Indikasi Cloned Cookie!",
                        [
                            'peer_ip' => $peer->ip_address,
                            'peer_client' => $peer->client_label,
                            'true_clone_divergence' => true,
                            'diff_hardware' => $diffHardware,
                        ]
                    );
                }
                continue;
            }

            // Different login sessions active concurrently (<15m):
            if (! $diffIp && ! $diffOsFamily && ! $diffBrowser && ! $diffHardware && ! $involvedBot) {
                continue;
            }
            // Ignore 1 PC + 1 HP on the EXACT SAME Home WiFi router (<= 2 devices, same country, different device class, no bot)
            if ($sameHomeWifi && ! $sameDeviceClass && $totalLiveSessionsCount <= 2 && ! $involvedBot && ! $diffCountry) {
                continue;
            }

            $sortedFps = [$peer->fingerprint_hash, $fp];
            sort($sortedFps);
            $pairKey = "v3r_mon_share:{$userId}:" . md5(implode('|', $sortedFps));
            if (! Cache::has($pairKey)) {
                Cache::put($pairKey, 1, 600);

                // Two distinct PCs (desktop+desktop with different IP/HW) or two distinct phones (mobile+mobile with different model/HW)
                // on different networks is high-confidence 2-person sharing, whereas 1 PC + 1 HP in 1 country is warning!
                $isTwoSameClassMachines = $diffIp && ! $sameHomeWifi && $sameDeviceClass && ($diffHardware || $diffExplicitModel || $diffBrowser);
                $isHighConfidenceAbuse = $involvedBot || $diffCountry || $isCrossCountryLive || $totalLiveSessionsCount >= 3 || $isTwoSameClassMachines;
                $sev = $isHighConfidenceAbuse ? 'critical' : 'warning';

                if ($diffCountry) {
                    $reasonDetail = "Multi-Negara aktif bersamaan ({$peer->country_code} [{$peer->ip_address}] vs {$sig['country_code']} [{$sig['ip_address']}])";
                } elseif ($totalLiveSessionsCount >= 3) {
                    $reasonDetail = "{$totalLiveSessionsCount} perangkat/sesi aktif bersamaan ({$peer->client_label} [{$peer->ip_address}] vs {$sig['client_label']} [{$sig['ip_address']}])";
                } elseif ($isTwoSameClassMachines) {
                    $peerHw = $peerSignals['hw_summary'] ?? $peer->client_label;
                    $curHw = $sig['hw_summary'] ?? $sig['client_label'];
                    $reasonDetail = "2 mesin {$sig['device_type']} berbeda aktif bersamaan di jaringan berbeda ({$peerHw} [{$peer->ip_address}] vs {$curHw} [{$sig['ip_address']}])";
                } elseif ($diffOsFamily) {
                    $reasonDetail = "2 perangkat aktif bersamaan dalam 1 negara ({$peer->client_label} vs {$sig['client_label']}) — Cek apakah PC+HP pribadi atau share";
                } else {
                    $reasonDetail = "2 sesi login berbeda aktif bersamaan ({$peer->client_label} [{$peer->ip_address}] vs {$sig['client_label']} [{$sig['ip_address']}])";
                }

                $prefixLabel = $isHighConfidenceAbuse ? 'Indikasi Kuat Berbagi Akun' : 'Multi-Perangkat Aktif (2 Device)';
                $this->writeEventLog(
                    $userId,
                    $sig,
                    $method,
                    $path,
                    $routeName,
                    'concurrent_sharing',
                    $sev,
                    "{$prefixLabel}: {$reasonDetail}",
                    [
                        'peer_ip' => $peer->ip_address,
                        'peer_client' => $peer->client_label,
                        'high_confidence_share' => $isHighConfidenceAbuse,
                        'live_sessions' => $totalLiveSessionsCount,
                        'diff_hardware' => $diffHardware,
                    ]
                );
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
                    'whitelisted_users' => 0,
                    'banned_users' => 0,
                ],
                'users' => [],
                'whitelisted_users' => [],
                'banned_users' => [],
                'logs' => [],
            ];
        }

        $since15m = $now->copy()->subMinutes(15);
        $since24h = $now->copy()->subHours(24);
        $since7d = $now->copy()->subDays(7);

        $selectCols = ['id', 'name', 'username', 'email', 'avatar_path', 'role', 'is_admin', 'is_banned', 'ban_reason', 'expired_at'];
        if ($this->hasBannedAtColumn()) {
            $selectCols[] = 'banned_at';
        }
        if ($this->hasWhitelistColumns()) {
            $selectCols[] = 'is_monitoring_whitelisted';
            $selectCols[] = 'monitoring_whitelist_note';
            $selectCols[] = 'monitoring_whitelisted_at';
        }

        $allUsers = User::query()
            ->select($selectCols)
            ->get()
            ->keyBy('id');

        $whitelistMap = $this->buildEffectiveWhitelistMap($allUsers);
        $whitelistedUserIds = array_keys(array_filter($whitelistMap, static fn (array $w): bool => ! empty($w['active'])));
        $whitelistedLookup = array_flip($whitelistedUserIds);

        $allDevices = UserAccessDevice::query()
            ->orderByDesc('last_seen_at')
            ->get()
            ->groupBy('user_id');

        $recentAlertsByUser = UserAccessLog::query()
            ->where('created_at', '>=', $since7d)
            ->whereIn('event_type', [
                'concurrent_sharing',
                'cloned_cookie_sharing',
                'script_detected',
                'forwarder_detected',
                'web_clone_detected',
                'header_spoofing',
                'bot_velocity',
            ])
            ->select(['id', 'user_id', 'event_type', 'severity', 'ip_address', 'client_label', 'meta'])
            ->get()
            ->reject(fn (UserAccessLog $lg): bool => $this->isLegacyCgnatFalsePositiveLog($lg))
            ->groupBy('user_id');

        $userSummaries = [];
        $whitelistedSummaries = [];
        $bannedSummaries = [];
        $bannedUserIds = [];
        $online15mUsers = 0;
        $sharingSuspects = 0;
        $automatedUsersCount = 0;
        $cloneWebUsersCount = 0;

        foreach ($allUsers as $uid => $u) {
            $isBanned = (bool) $u->is_banned;
            if ($isBanned) {
                $bannedUserIds[] = (int) $uid;
            }
            $isWhitelisted = isset($whitelistedLookup[$uid]);
            $wlInfo = $whitelistMap[$uid] ?? ['active' => false, 'note' => null, 'at' => null];

            $rawDevices = $allDevices->get($uid, collect());
            $uDevices = $this->collapseLogicalDevices($rawDevices);
            $uAlerts = $recentAlertsByUser->get($uid, collect());

            $ips15m = [];
            $liveConcurrencySlots15m = [];
            $homeWifiBuckets15m = [];
            $ips24h = [];
            $sessions24h = [];
            $ipsAll = [];
            $countries24h = [];
            $countriesAll = [];
            $osFamilies7d = [];
            $osLabels7d = [];
            $automatedHits = 0;
            $cloneHits = 0;
            $totalHits = 0;
            $apiHits = 0;
            $detectedScripts = [];
            $detectedCloneDomains = [];
            $distinctHwIds7d = [];
            $hasProxyForwarder = false;
            $latestSeen = null;

            foreach ($rawDevices as $rDev) {
                $ipsAll[$rDev->ip_address] = true;
                if ($rDev->country_code) {
                    $countriesAll[$rDev->country_code] = true;
                }
                if ($rDev->last_seen_at && $rDev->last_seen_at->gte($since24h)) {
                    $ips24h[$rDev->ip_address] = true;
                    if ($rDev->country_code) {
                        $countries24h[$rDev->country_code] = true;
                    }
                }
            }

            foreach ($uDevices as $dev) {
                $totalHits += (int) $dev->total_hits;
                $apiHits += (int) $dev->api_hits;
                if ($dev->is_proxy_forwarded) {
                    $hasProxyForwarder = true;
                }
                $dSigs = is_array($dev->header_signals) ? $dev->header_signals : [];
                if (! empty($dSigs['hw_id']) && $dev->last_seen_at && $dev->last_seen_at->gte($since7d)) {
                    $distinctHwIds7d[(string) $dSigs['hw_id']] = true;
                }
                if ($dev->client_kind === 'web_clone' || ! empty($dSigs['clone_domain'])) {
                    $cloneHits += max(1, (int) $dev->total_hits);
                    $cDom = (string) ($dSigs['clone_domain'] ?? 'external-clone');
                    $detectedCloneDomains[$cDom] = true;
                } elseif ($dev->is_automated) {
                    $automatedHits += max(1, (int) $dev->total_hits);
                    $detectedScripts[$dev->client_label] = $dev->client_kind;
                }
                if ($dev->last_seen_at) {
                    if ($latestSeen === null || $dev->last_seen_at->gt($latestSeen)) {
                        $latestSeen = $dev->last_seen_at;
                    }
                    if ($dev->last_seen_at->gte($since15m)) {
                        $ips15m[$dev->ip_address] = true;
                        $slotKey = $this->logicalDeviceSlotKey($dev);
                        $liveConcurrencySlots15m[$slotKey] = true;
                        $homeWifiBuckets15m[$this->homeWifiPrefix((string) $dev->ip_address)] = true;
                    }
                    if ($dev->last_seen_at->gte($since24h)) {
                        $sessions24h[$this->logicalDeviceSlotKey($dev)] = true;
                    }
                    if ($dev->last_seen_at->gte($since7d) && $dev->os_name && ! $dev->is_automated) {
                        $fam = $this->normalizeOsFamily($dev->os_name);
                        if ($fam !== '' && $fam !== 'Unknown') {
                            $osFamilies7d[$fam] = true;
                            if (! isset($osLabels7d[$fam])) {
                                $osLabels7d[$fam] = $fam;
                            }
                        }
                    }
                }
            }

            $criticalShareCount = $uAlerts
                ->where('event_type', 'concurrent_sharing')
                ->where('severity', 'critical')
                ->count();
            $warningShareCount = $uAlerts
                ->where('event_type', 'concurrent_sharing')
                ->where('severity', '!=', 'critical')
                ->count();
            $clonedCookieCount = $uAlerts->where('event_type', 'cloned_cookie_sharing')->count();
            $scriptEventsCount = $uAlerts->whereIn('event_type', ['script_detected', 'forwarder_detected', 'bot_velocity'])->count();
            $botVelocityCount = $uAlerts->where('event_type', 'bot_velocity')->count();
            $webCloneEventsCount = $uAlerts->where('event_type', 'web_clone_detected')->count();
            $headerSpoofCount = $uAlerts->where('event_type', 'header_spoofing')->count();

            $distinctLiveSessions15m = count($liveConcurrencySlots15m);
            // If <= 2 live devices share the exact same home WiFi router (/32 IPv4 or /64 IPv6) in 1 country without bots, treat as 1 home owner
            $isSameHomeWifiPair15m = $distinctLiveSessions15m === 2
                && count($homeWifiBuckets15m) === 1
                && count($countries24h) <= 1
                && $automatedHits === 0
                && $cloneHits === 0;

            $isOnlineNow = count($ips15m) > 0;
            if (! $isWhitelisted && ! $isBanned && $isOnlineNow) {
                $online15mUsers++;
            }

            $riskScore = 0;
            $riskReasons = [];
            $hasCriticalTrigger = false;
            $hasCloneTrigger = $cloneHits > 0 || $webCloneEventsCount > 0 || $headerSpoofCount > 0;

            if ($cloneHits > 0 || $webCloneEventsCount > 0) {
                $riskScore += 85;
                $hasCriticalTrigger = true;
                $domList = ! empty($detectedCloneDomains) ? implode(', ', array_keys($detectedCloneDomains)) : 'Domain Eksternal';
                $riskReasons[] = "Clone Web / Proxy Mirror ({$domList})";
            }
            if ($headerSpoofCount > 0) {
                $riskScore += 80;
                $hasCriticalTrigger = true;
                $riskReasons[] = "Spoofing IP / Header Proxy ({$headerSpoofCount}x)";
            }
            if ($automatedHits > 0 || $scriptEventsCount > 0) {
                $riskScore += 75;
                $hasCriticalTrigger = true;
                foreach (array_keys($detectedScripts) as $sLabel) {
                    $riskReasons[] = "Script/Bot: {$sLabel}";
                }
                if ($botVelocityCount > 0) {
                    $riskReasons[] = "Bot Auto-Gacha Burst ({$botVelocityCount}x)";
                }
                if (empty($detectedScripts) && $botVelocityCount === 0) {
                    $riskReasons[] = 'Terdeteksi Script / Cookie Forwarder';
                }
            }
            if ($clonedCookieCount > 0) {
                $riskScore += 70;
                $hasCriticalTrigger = true;
                $riskReasons[] = "Cloned Session Cookie / Ping-Pong IP ({$clonedCookieCount}x)";
            }
            if (count($countries24h) >= 2) {
                $riskScore += 65;
                $hasCriticalTrigger = true;
                $riskReasons[] = 'Multi-Negara 24j (' . implode(', ', array_keys($countries24h)) . ')';
            } elseif (count($countriesAll) >= 2) {
                $riskScore += 25;
                $riskReasons[] = 'Riwayat Multi-Negara (' . implode(', ', array_keys($countriesAll)) . ')';
            }

            if ($distinctLiveSessions15m >= 3) {
                $riskScore += 70;
                $hasCriticalTrigger = true;
                $riskReasons[] = "{$distinctLiveSessions15m} Perangkat/Sesi Aktif Bersamaan (<15m)";
            } elseif ($distinctLiveSessions15m === 2 && ! $isSameHomeWifiPair15m) {
                $riskScore += 38;
                $riskReasons[] = '2 Perangkat Aktif Bersamaan (Cek PC+HP Pribadi / Share)';
            }

            if (count($distinctHwIds7d) >= 3) {
                $riskScore += 55;
                $hasCriticalTrigger = true;
                $riskReasons[] = count($distinctHwIds7d) . ' Mesin Fisik (Hardware) Berbeda Terdeteksi';
            }

            if (count($sessions24h) >= 4) {
                $riskScore += 55;
                $hasCriticalTrigger = true;
                $riskReasons[] = count($sessions24h) . ' Sesi Login Berbeda dalam 24 Jam';
            } elseif ($criticalShareCount > 0) {
                $riskScore += 55;
                $hasCriticalTrigger = true;
                $riskReasons[] = "Indikasi Kuat Share Akun ({$criticalShareCount}x)";
            } elseif ($warningShareCount > 0 && $distinctLiveSessions15m < 2) {
                $riskScore += 30;
                $riskReasons[] = "Riwayat 2 Perangkat ({$warningShareCount}x)";
            }

            if (count($osFamilies7d) >= 3) {
                $riskScore += 55;
                $hasCriticalTrigger = true;
                $riskReasons[] = count($osFamilies7d) . ' OS Berbeda (' . implode(' + ', array_keys($osLabels7d)) . ')';
            } elseif (count($osFamilies7d) === 2 && ! $isSameHomeWifiPair15m) {
                $riskScore += 20;
                $riskReasons[] = '2 OS (' . implode(' + ', array_keys($osLabels7d)) . ')';
            }

            if ($hasProxyForwarder) {
                $riskScore += 15;
                $riskReasons[] = 'Multi-Hop Proxy / Forwarded Header';
            }

            $riskScore = min(100, $riskScore);
            $riskLevel = 'normal';
            if ($hasCriticalTrigger) {
                $riskLevel = 'critical';
            } elseif ($riskScore >= 25 || (count($osFamilies7d) >= 2 && ! $isSameHomeWifiPair15m) || $warningShareCount > 0) {
                $riskLevel = 'warning';
            }

            $verdictCode = 'normal';
            $verdictLabel = 'AMAN / WAJAR';
            if ($hasCloneTrigger) {
                $verdictCode = 'web_clone';
                $verdictLabel = $webCloneEventsCount > 0 || $cloneHits > 0
                    ? 'CLONE WEB / PROXY MIRROR'
                    : 'SPOOFING HEADER / PROXY';
            } elseif ($automatedHits > 0 || $scriptEventsCount > 0) {
                $verdictCode = 'bot_forwarder';
                $verdictLabel = 'BOT / SCRIPT / FORWARDER';
            } elseif (
                $clonedCookieCount > 0 ||
                $criticalShareCount > 0 ||
                $distinctLiveSessions15m >= 3 ||
                count($countries24h) >= 2 ||
                count($sessions24h) >= 4 ||
                count($distinctHwIds7d) >= 3 ||
                count($osFamilies7d) >= 3
            ) {
                $verdictCode = 'confirmed_share';
                $verdictLabel = 'SHARE AKUN TERKONFIRMASI';
            } elseif ($riskLevel === 'warning') {
                $verdictCode = 'personal_2_device';
                $verdictLabel = '2 DEVICE (PC+HP / CEK SHARE)';
            }

            if (! $isWhitelisted && ! $isBanned) {
                if (
                    in_array($verdictCode, ['confirmed_share', 'personal_2_device'], true) ||
                    ($distinctLiveSessions15m >= 2 && ! $isSameHomeWifiPair15m)
                ) {
                    $sharingSuspects++;
                }
                if ($automatedHits > 0 || $scriptEventsCount > 0) {
                    $automatedUsersCount++;
                }
                if ($hasCloneTrigger) {
                    $cloneWebUsersCount++;
                }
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

            $itemSummary = [
                'id' => (int) $u->id,
                'name' => (string) $u->name,
                'username' => (string) ($u->username ?? ''),
                'email' => (string) $u->email,
                'avatar_url' => $u->avatar_url,
                'role' => $u->is_admin ? 'admin' : strtolower((string) ($u->role ?: 'user')),
                'is_admin' => (bool) $u->is_admin,
                'is_banned' => $isBanned,
                'ban_reason' => $u->ban_reason,
                'banned_at_ts' => $u->banned_at ? $u->banned_at->getTimestamp() : 0,
                'banned_at_local' => $u->banned_at
                    ? $u->banned_at->copy()->setTimezone($tzName)->format('d M Y H:i')
                    : null,
                'is_whitelisted' => $isWhitelisted,
                'whitelist_note' => $wlInfo['note'],
                'whitelisted_at_local' => ! empty($wlInfo['at'])
                    ? Carbon::parse($wlInfo['at'])->setTimezone($tzName)->format('d M Y H:i')
                    : null,
                'is_online_15m' => $isOnlineNow,
                'risk_level' => ($isWhitelisted && ! $isBanned) ? 'normal' : $riskLevel,
                'risk_score' => ($isWhitelisted && ! $isBanned) ? 0 : $riskScore,
                'risk_reasons' => ($isWhitelisted && ! $isBanned) ? [] : $riskReasons,
                'verdict_code' => ($isWhitelisted && ! $isBanned) ? 'normal' : $verdictCode,
                'verdict_label' => ($isWhitelisted && ! $isBanned) ? 'WHITELISTED' : $verdictLabel,
                'clone_hits' => $cloneHits + $webCloneEventsCount + $headerSpoofCount,
                'active_ips_15m' => $distinctLiveSessions15m,
                'unique_ips_24h' => count($ips24h),
                'unique_ips_total' => count($ipsAll),
                'unique_devices_24h' => count($sessions24h),
                'unique_devices_total' => $uDevices->count(),
                'distinct_os_count' => count($osFamilies7d),
                'countries' => array_keys($countriesAll),
                'automated_hits' => $automatedHits,
                'total_hits' => $totalHits,
                'api_hits' => $apiHits,
                'last_seen_ts' => $latestSeen ? $latestSeen->getTimestamp() : 0,
                'last_seen_local' => $latestSeen ? $latestSeen->copy()->setTimezone($tzName)->format('Y-m-d H:i:s') : '-',
                'devices' => $devicePreviews,
            ];

            if ($isBanned) {
                $bannedSummaries[] = $itemSummary;
            } elseif ($isWhitelisted) {
                $whitelistedSummaries[] = $itemSummary;
            } else {
                $userSummaries[] = $itemSummary;
            }
        }

        $sortFn = static function (array $a, array $b): int {
            if ($b['risk_score'] !== $a['risk_score']) {
                return $b['risk_score'] <=> $a['risk_score'];
            }
            if ($b['is_online_15m'] !== $a['is_online_15m']) {
                return $b['is_online_15m'] <=> $a['is_online_15m'];
            }
            return $b['last_seen_ts'] <=> $a['last_seen_ts'];
        };
        usort($userSummaries, $sortFn);
        usort($whitelistedSummaries, $sortFn);
        usort($bannedSummaries, static function (array $a, array $b): int {
            if (($b['banned_at_ts'] ?? 0) !== ($a['banned_at_ts'] ?? 0)) {
                return ($b['banned_at_ts'] ?? 0) <=> ($a['banned_at_ts'] ?? 0);
            }
            if ($b['last_seen_ts'] !== $a['last_seen_ts']) {
                return $b['last_seen_ts'] <=> $a['last_seen_ts'];
            }
            return $b['risk_score'] <=> $a['risk_score'];
        });

        $excludedMainUserIds = array_values(array_unique(array_merge($whitelistedUserIds, $bannedUserIds)));

        // Query Detailed Event Stream (strictly excluding whitelisted & banned users unless filtering a specific user_id directly)
        $logsQuery = UserAccessLog::query()->orderByDesc('id');
        if (! empty($filters['user_id'])) {
            $logsQuery->where('user_id', (int) $filters['user_id']);
        } elseif (! empty($excludedMainUserIds)) {
            $logsQuery->whereNotIn('user_id', $excludedMainUserIds);
        }
        $cat = (string) ($filters['category'] ?? 'all');
        if ($cat === 'sharing') {
            $logsQuery->whereIn('event_type', ['concurrent_sharing', 'cloned_cookie_sharing', 'new_device', 'ip_change']);
        } elseif ($cat === 'automated') {
            $logsQuery->whereIn('event_type', ['script_detected', 'forwarder_detected', 'bot_velocity']);
        } elseif ($cat === 'clone') {
            $logsQuery->whereIn('event_type', ['web_clone_detected', 'header_spoofing']);
        } elseif ($cat === 'critical') {
            $logsQuery->where('severity', 'critical');
        }

        $rawLogs = $logsQuery->limit(240)->get();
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

        $critQuery = UserAccessLog::query()
            ->where('created_at', '>=', $since24h)
            ->where('severity', 'critical')
            ->select(['id', 'user_id', 'event_type', 'ip_address', 'client_label', 'meta']);
        if (! empty($excludedMainUserIds)) {
            $critQuery->whereNotIn('user_id', $excludedMainUserIds);
        }
        $critical24h = $critQuery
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
                'clone_web_users' => $cloneWebUsersCount,
                'critical_events_24h' => $critical24h,
                'whitelisted_users' => count($whitelistedSummaries),
                'banned_users' => count($bannedSummaries),
            ],
            'users' => $userSummaries,
            'whitelisted_users' => $whitelistedSummaries,
            'banned_users' => $bannedSummaries,
            'logs' => $formattedLogs,
        ];
    }

    /**
     * Detailed forensic drilldown for a single user (all devices + last 200 events, works for whitelisted users too!).
     */
    public function buildUserForensicDetail(User $targetUser, string $displayTz = UserTimezone::DEFAULT_TZ): array
    {
        $tzMeta = UserTimezone::meta($displayTz);
        $tzName = $tzMeta['tz'];
        $since15m = now()->subMinutes(15);
        $isWhitelisted = $this->isUserWhitelisted($targetUser);
        $whitelistNote = $this->getUserWhitelistNote($targetUser);

        $rawDevices = UserAccessDevice::query()
            ->where('user_id', $targetUser->id)
            ->orderByDesc('last_seen_at')
            ->get();

        $devices = $this->collapseLogicalDevices($rawDevices)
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
                'is_whitelisted' => $isWhitelisted,
                'whitelist_note' => $whitelistNote,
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
     * Suppresses historical false-positive cloned_cookie_sharing / concurrent_sharing records
     * caused by Dual-Stack IPv4+IPv6 Happy Eyeballs, Multi-Pool ISP CGNAT on the same cookie, or Android UA-reduction on the same IP.
     */
    private function isLegacyCgnatFalsePositiveLog(UserAccessLog $lg): bool
    {
        if (! in_array($lg->event_type, ['cloned_cookie_sharing', 'concurrent_sharing'], true)) {
            return false;
        }
        $meta = is_array($lg->meta) ? $lg->meta : [];
        if (! empty($meta['true_clone_divergence']) || ! empty($meta['high_confidence_share'])) {
            return false;
        }
        $peerIp = trim((string) ($meta['peer_ip'] ?? ''));
        $peerClient = trim((string) ($meta['peer_client'] ?? ''));
        $curClient = trim((string) $lg->client_label);
        $curIp = trim((string) $lg->ip_address);

        // 1. Same exact browser + OS + device model on same HttpOnly cookie = Dual-Stack IPv4/IPv6 or ISP multi-pool CGNAT
        if ($lg->event_type === 'cloned_cookie_sharing' && $peerClient !== '' && $peerClient === $curClient) {
            return true;
        }

        // 2. Android UA-reduction (Android 10; K vs Android 14) on exact same IP
        if ($peerIp !== '' && $peerIp === $curIp) {
            return true;
        }

        // 3. Same browser/OS across Dual-Stack IPv4+IPv6 or same /16 CGNAT
        if ($peerClient !== '' && $peerClient === $curClient && $peerIp !== '') {
            if ($this->isSameIpNetworkBucket($peerIp, $curIp) || $this->isDualStackPair($peerIp, $curIp)) {
                return true;
            }
            // Pre-fix XL multi-pool CGNAT (112.215.x.x + 140.213.x.x) on same client
            if (! isset($meta['live_sessions'])) {
                return true;
            }
        }

        return false;
    }

    public function hasBannedAtColumn(): bool
    {
        try {
            return (bool) Cache::remember('v3r_mon_ban_at_col_v1', 60, static function (): bool {
                return Schema::hasTable('users') && Schema::hasColumn('users', 'banned_at');
            });
        } catch (\Throwable) {
            return false;
        }
    }

    public function hasWhitelistColumns(): bool
    {
        try {
            return (bool) Cache::remember('v3r_mon_wl_cols_v1', 30, static function (): bool {
                return Schema::hasTable('users') && Schema::hasColumn('users', 'is_monitoring_whitelisted');
            });
        } catch (\Throwable) {
            return false;
        }
    }

    public function isUserWhitelisted(User $user): bool
    {
        $fb = $this->readWhitelistFallbackFile();
        $uidKey = (string) $user->id;

        if ($this->hasWhitelistColumns()) {
            $dbVal = $user->getAttribute('is_monitoring_whitelisted');
            if ($dbVal !== null) {
                return (bool) $dbVal;
            }
        }

        if (isset($fb[$uidKey]) && array_key_exists('active', $fb[$uidKey])) {
            return (bool) $fb[$uidKey]['active'];
        }

        return (bool) $user->is_admin;
    }

    public function getUserWhitelistNote(User $user): ?string
    {
        if ($this->hasWhitelistColumns()) {
            $note = trim((string) ($user->getAttribute('monitoring_whitelist_note') ?? ''));
            if ($note !== '') {
                return $note;
            }
        }
        $fb = $this->readWhitelistFallbackFile();
        $uidKey = (string) $user->id;
        if (! empty($fb[$uidKey]['note'])) {
            return (string) $fb[$uidKey]['note'];
        }
        return $user->is_admin ? 'Admin Utama' : null;
    }

    public function setUserWhitelist(User $user, bool $active, ?string $note = null): void
    {
        $cleanNote = $active ? (substr(trim((string) $note), 0, 185) ?: null) : null;
        $now = now();

        if ($this->hasWhitelistColumns()) {
            $user->forceFill([
                'is_monitoring_whitelisted' => $active,
                'monitoring_whitelist_note' => $cleanNote,
                'monitoring_whitelisted_at' => $active ? $now : null,
            ])->save();
        }

        // Mirror to fallback file so pre-migration or cache reads stay 100% consistent
        try {
            $path = storage_path('app/monitoring_whitelist.json');
            $data = $this->readWhitelistFallbackFile();
            $data[(string) $user->id] = [
                'active' => $active,
                'note' => $cleanNote,
                'at' => $active ? $now->toIso8601String() : null,
            ];
            @file_put_contents($path, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            @chmod($path, 0600);
        } catch (\Throwable) {
        }
    }

    /**
     * @param  \Illuminate\Support\Collection<int, User>  $users
     * @return array<int, array{active:bool, note:?string, at:?string}>
     */
    private function buildEffectiveWhitelistMap($users): array
    {
        $hasCols = $this->hasWhitelistColumns();
        $fb = $this->readWhitelistFallbackFile();
        $out = [];

        foreach ($users as $uid => $u) {
            $k = (string) $uid;
            if ($hasCols) {
                $active = (bool) $u->getAttribute('is_monitoring_whitelisted');
                $note = $u->getAttribute('monitoring_whitelist_note') ?: ($active && $u->is_admin ? 'Admin Utama' : null);
                $atRaw = $u->getAttribute('monitoring_whitelisted_at');
                $at = $atRaw ? (string) $atRaw : ($fb[$k]['at'] ?? null);
            } elseif (isset($fb[$k])) {
                $active = (bool) ($fb[$k]['active'] ?? false);
                $note = $fb[$k]['note'] ?? null;
                $at = $fb[$k]['at'] ?? null;
            } else {
                $active = (bool) $u->is_admin;
                $note = $active ? 'Admin Utama' : null;
                $at = null;
            }
            $out[(int) $uid] = [
                'active' => $active,
                'note' => $note ? (string) $note : null,
                'at' => $at ? (string) $at : null,
            ];
        }

        return $out;
    }

    /**
     * @return array<string, array{active?:bool, note?:?string, at?:?string}>
     */
    private function readWhitelistFallbackFile(): array
    {
        $path = storage_path('app/monitoring_whitelist.json');
        if (! is_file($path)) {
            return [];
        }
        $decoded = json_decode((string) @file_get_contents($path), true);
        return is_array($decoded) ? $decoded : [];
    }

    private function normalizeOsFamily(?string $osName): string
    {
        $s = strtolower(trim((string) $osName));
        if ($s === '') {
            return '';
        }
        if (str_starts_with($s, 'android')) {
            return 'Android';
        }
        if (str_contains($s, 'iphone') || str_starts_with($s, 'ios')) {
            return 'iOS';
        }
        if (str_contains($s, 'ipad')) {
            return 'iPadOS';
        }
        if (str_starts_with($s, 'windows')) {
            return 'Windows';
        }
        if (str_contains($s, 'mac')) {
            return 'macOS';
        }
        if (str_contains($s, 'chromeos')) {
            return 'ChromeOS';
        }
        if (str_contains($s, 'linux')) {
            return 'Linux';
        }
        return (string) $osName;
    }

    private function isDualStackPair(string $ipA, string $ipB): bool
    {
        $aIsV6 = str_contains($ipA, ':');
        $bIsV6 = str_contains($ipB, ':');
        return $aIsV6 !== $bIsV6;
    }

    private function homeWifiPrefix(string $ip): string
    {
        $ip = trim($ip);
        if (str_contains($ip, ':')) {
            $bin = @inet_pton($ip);
            if ($bin !== false && strlen($bin) === 16) {
                return 'v6h:' . bin2hex(substr($bin, 0, 8)); // /64 home WiFi prefix
            }
            $parts = explode(':', $ip);
            return 'v6h:' . implode(':', array_slice($parts, 0, 4));
        }
        return 'v4h:' . $ip;
    }

    private function isSameHomeWifiNetwork(string $ipA, string $ipB): bool
    {
        if ($ipA === '' || $ipB === '') {
            return false;
        }
        return $this->homeWifiPrefix($ipA) === $this->homeWifiPrefix($ipB);
    }

    private function logicalDeviceSlotKey(UserAccessDevice $d): string
    {
        if ($d->is_automated) {
            return 'bot:' . $d->ip_address . ':' . $d->client_kind;
        }
        $osFam = $this->normalizeOsFamily($d->os_name);
        if (! empty($d->session_id_hash)) {
            return implode('|', [
                'sid:' . $d->session_id_hash,
                $osFam,
                (string) ($d->browser_name ?? ''),
                (string) ($d->device_model ?? ''),
                (string) ($d->country_code ?? ''),
            ]);
        }
        return implode('|', [
            $this->ipNetworkBucket((string) $d->ip_address),
            $osFam,
            (string) ($d->browser_name ?? ''),
            (string) $d->client_label,
        ]);
    }

    private function logicalDeviceSlotKeyFromSig(array $sig): string
    {
        if (! empty($sig['is_automated'])) {
            return 'bot:' . ($sig['ip_address'] ?? '') . ':' . ($sig['client_kind'] ?? '');
        }
        $osFam = $this->normalizeOsFamily($sig['os_name'] ?? null);
        if (! empty($sig['session_id_hash'])) {
            return implode('|', [
                'sid:' . $sig['session_id_hash'],
                $osFam,
                (string) ($sig['browser_name'] ?? ''),
                (string) ($sig['device_model'] ?? ''),
                (string) ($sig['country_code'] ?? ''),
            ]);
        }
        return implode('|', [
            $this->ipNetworkBucket((string) ($sig['ip_address'] ?? '')),
            $osFam,
            (string) ($sig['browser_name'] ?? ''),
            (string) ($sig['client_label'] ?? ''),
        ]);
    }

    /**
     * Collapses historical pre-upgrade duplicate UserAccessDevice rows that belong to the exact same
     * physical browser session (e.g. IPv4 + IPv6 Dual-Stack or multi-pool CGNAT on the same session cookie).
     *
     * @param  \Illuminate\Support\Collection<int, UserAccessDevice>  $devices
     * @return \Illuminate\Support\Collection<int, UserAccessDevice>
     */
    private function collapseLogicalDevices($devices)
    {
        if ($devices->count() <= 1) {
            return $devices;
        }

        $grouped = [];
        foreach ($devices as $d) {
            $key = $this->logicalDeviceSlotKey($d);
            if (! isset($grouped[$key])) {
                $grouped[$key] = clone $d;
            } else {
                /** @var UserAccessDevice $primary */
                $primary = $grouped[$key];
                $primary->total_hits = (int) $primary->total_hits + (int) $d->total_hits;
                $primary->api_hits = (int) $primary->api_hits + (int) $d->api_hits;
                if ($d->first_seen_at && (! $primary->first_seen_at || $d->first_seen_at->lt($primary->first_seen_at))) {
                    $primary->first_seen_at = $d->first_seen_at;
                }
                if ($d->ip_address && $d->ip_address !== $primary->ip_address) {
                    $sigs = is_array($primary->header_signals) ? $primary->header_signals : [];
                    $recent = is_array($sigs['recent_ips'] ?? null) ? $sigs['recent_ips'] : [];
                    if (! in_array($d->ip_address, $recent, true) && count($recent) < 5) {
                        $recent[] = $d->ip_address;
                    }
                    $sigs['recent_ips'] = $recent;
                    $primary->header_signals = $sigs;
                }
            }
        }

        return collect(array_values($grouped));
    }
}
