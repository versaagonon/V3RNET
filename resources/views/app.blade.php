@php
    $forwardedProto = strtolower((string) request()->header('X-Forwarded-Proto', ''));
    $scheme = (request()->isSecure() || $forwardedProto === 'https') ? 'https' : request()->getScheme();
    $rawHost = trim((string) request()->getHttpHost());
    $safeHost = preg_match('/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/', $rawHost) ? $rawHost : '';
    $fallbackOrigin = rtrim((string) config('app.url', 'http://localhost'), '/');
    $origin = $safeHost !== '' ? ($scheme . '://' . $safeHost) : $fallbackOrigin;
    $safePath = '/' . ltrim((string) request()->getPathInfo(), '/');
    $currentUrl = $origin . $safePath;
    $ogImage = $origin . '/images/og-thumbnail.jpg';
    $ogImagePng = $origin . '/images/og-thumbnail.png';
    $ogTitle = 'V3RNET — Jaringan Nomor Virtual & OTP Real-Time';
    $ogDescription = 'Platform manajemen nomor virtual real-time: konsol live, tracker prefix 30 detik, direktori list prefix global, dan kotak OTP tanpa jeda.';
@endphp
<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}" class="dark" style="background-color:#0a0a0a;color-scheme:dark;">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover">
        <meta name="application-name" content="V3RNET">
        <meta name="apple-mobile-web-app-title" content="V3RNET">
        <meta name="mobile-web-app-capable" content="yes">
        <meta name="apple-mobile-web-app-capable" content="yes">
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
        <meta name="format-detection" content="telephone=no">
        <meta name="theme-color" content="#0a0a0a" id="v3rnet-theme-color">
        <meta name="description" content="{{ $ogDescription }}">

        <!-- Dynamic Open Graph / Link Preview (WhatsApp, Telegram, Discord, Facebook, iMessage) -->
        <meta property="og:type" content="website">
        <meta property="og:site_name" content="V3RNET">
        <meta property="og:url" content="{{ $currentUrl }}">
        <meta property="og:title" content="{{ $ogTitle }}">
        <meta property="og:description" content="{{ $ogDescription }}">
        <meta property="og:image" content="{{ $ogImage }}">
        <meta property="og:image:secure_url" content="{{ str_replace('http://', 'https://', $ogImage) }}">
        <meta property="og:image:type" content="image/jpeg">
        <meta property="og:image:width" content="1200">
        <meta property="og:image:height" content="630">
        <meta property="og:image:alt" content="V3RNET Global Virtual Number & Live OTP Network">
        <meta property="og:image" content="{{ $ogImagePng }}">
        <meta property="og:image:type" content="image/png">
        <meta property="og:image:width" content="1200">
        <meta property="og:image:height" content="630">

        <!-- Twitter / X Large Landscape Card -->
        <meta name="twitter:card" content="summary_large_image">
        <meta name="twitter:title" content="{{ $ogTitle }}">
        <meta name="twitter:description" content="{{ $ogDescription }}">
        <meta name="twitter:image" content="{{ $ogImage }}">
        <meta name="twitter:image:alt" content="V3RNET Landing Page Preview">
        <link rel="image_src" href="{{ $ogImage }}">

        <!-- PWA Manifest & Icons (Generated from V3RNET Logo) -->
        <link rel="manifest" href="/manifest.json">
        <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32x32.png">
        <link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16x16.png">
        <link rel="shortcut icon" href="/favicon.ico">
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png">

        <title inertia>{{ config('app.name', 'V3RNET') }}</title>

        <!-- Zero-Flash Theme, Lang & Chrome Color Sync -->
        <script>
            window.__V3RNET_DETECTED_LANG__ = @json(\App\Http\Middleware\HandleInertiaRequests::detectPreferredLang(request()));
            (function () {
                try {
                    var savedTheme = localStorage.getItem('theme');
                    var isDark = savedTheme !== 'light';
                    var html = document.documentElement;
                    var bg = isDark ? '#0a0a0a' : '#fafafa';
                    html.classList.toggle('dark', isDark);
                    html.style.backgroundColor = bg;
                    html.style.colorScheme = isDark ? 'dark' : 'light';
                    var meta = document.getElementById('v3rnet-theme-color');
                    if (meta) meta.setAttribute('content', bg);

                    var savedLang = localStorage.getItem('v3rnet_lang');
                    var resolvedLang = (savedLang === 'id' || savedLang === 'en' || savedLang === 'zh')
                        ? savedLang
                        : (window.__V3RNET_DETECTED_LANG__ || 'id');
                    if (!savedLang && resolvedLang === 'id') {
                        var navLang = (navigator.language || '').toLowerCase();
                        var tz = '';
                        try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
                        if (navLang.indexOf('zh') === 0 || tz === 'Asia/Shanghai' || tz === 'Asia/Hong_Kong' || tz === 'Asia/Taipei' || tz === 'Asia/Macau') {
                            resolvedLang = 'zh';
                        } else if (navLang && navLang.indexOf('id') !== 0 && tz.indexOf('Asia/Jakarta') === -1 && tz.indexOf('Asia/Makassar') === -1 && tz.indexOf('Asia/Jayapura') === -1) {
                            resolvedLang = 'en';
                        }
                    }
                    html.lang = resolvedLang === 'zh' ? 'zh-CN' : resolvedLang;

                    var isAndroid = /Android/i.test(navigator.userAgent || '');
                    var isStandalonePwa =
                        window.matchMedia &&
                        (window.matchMedia('(display-mode: standalone)').matches ||
                            window.matchMedia('(display-mode: fullscreen)').matches ||
                            window.matchMedia('(display-mode: minimal-ui)').matches);
                    html.classList.toggle('android-pwa', isAndroid && isStandalonePwa);
                } catch (e) {}
            })();
        </script>

        <!-- Fonts -->
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">

        <!-- Scripts -->
        @routes
        @viteReactRefresh
        @vite(['resources/js/app.tsx', "resources/js/Pages/{$page['component']}.tsx"])
        @inertiaHead
    </head>
    <body class="font-sans antialiased bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
        @inertia
    </body>
</html>
