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

        <!-- PWA Manifest & Icons (Generated from V3RNET Logo) -->
        <link rel="manifest" href="/manifest.json">
        <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32x32.png">
        <link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16x16.png">
        <link rel="shortcut icon" href="/favicon.ico">
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png">

        <title inertia>{{ config('app.name', 'V3RNET') }}</title>

        <!-- Zero-Flash Theme, Lang & Chrome Color Sync -->
        <script>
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
                    html.lang = savedLang === 'en' ? 'en' : 'id';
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
