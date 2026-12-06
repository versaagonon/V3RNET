<!DOCTYPE html>
<html lang="id" class="dark">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>404 Not Found — V3RNET</title>
    <link rel="icon" type="image/png" href="/images/logo.png">
    @vite(['resources/css/app.css'])
</head>
<body class="min-h-[100dvh] bg-neutral-950 text-white antialiased relative overflow-x-hidden flex flex-col items-center justify-center px-4 py-10">
    {{-- Background GIF identical to Login / GuestLayout --}}
    <div class="fixed inset-0 z-0 pointer-events-none">
        <img
            src="/images/background/login2.gif"
            alt="V3RNET Background"
            class="w-full h-full object-cover opacity-65"
        />
        <div class="absolute inset-0 bg-neutral-950/60"></div>
    </div>

    <div class="relative z-10 w-full max-w-md sm:max-w-lg flex flex-col items-center">
        {{-- Floating Logo --}}
        <a href="{{ url('/') }}" class="mb-7 inline-flex items-center gap-2.5 group">
            <img
                src="/images/logo.png"
                alt="V3RNET Logo"
                class="w-9 h-9 object-contain flex-shrink-0 transition-transform group-hover:scale-105"
            />
            <span class="text-white italic font-black tracking-tighter uppercase text-2xl sm:text-3xl leading-none">
                V3R<span class="text-lime-500">NET</span>
            </span>
        </a>

        {{-- Glass Card --}}
        <div
            style="-webkit-backdrop-filter: blur(18px) saturate(140%); backdrop-filter: blur(18px) saturate(140%);"
            class="w-full rounded-xl bg-neutral-900/90 border border-neutral-800/80 shadow-2xl shadow-black/60 px-6 py-8 sm:px-10 sm:py-10 text-center"
        >
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-lime-500/15 border border-lime-500/30 text-lime-400 text-[10px] font-black uppercase tracking-[0.2em] mb-4">
                ERROR 404 • ROUTE NOT FOUND
            </div>

            <div class="text-6xl sm:text-7xl font-black italic tracking-tighter text-white leading-none select-none">
                4<span class="text-lime-500">0</span>4
            </div>

            <h1 class="mt-3 text-lg sm:text-xl font-black uppercase italic tracking-tight text-white">
                HALAMAN TIDAK DITEMUKAN
            </h1>
            <p class="mt-2 text-xs font-medium text-neutral-400 leading-relaxed max-w-sm mx-auto">
                Rute atau halaman yang Anda tuju tidak tersedia, sudah dipindahkan, atau URL salah ketik.
            </p>

            <div class="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
                <a
                    href="{{ auth()->check() ? url('/dashboard') : url('/login') }}"
                    class="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 font-black text-xs uppercase tracking-widest transition-all shadow-lg shadow-lime-500/20"
                >
                    {{ auth()->check() ? 'Ke Dashboard' : 'Ke Halaman Login' }}
                </a>
                <button
                    type="button"
                    onclick="window.history.length > 1 ? window.history.back() : (window.location.href='{{ url('/') }}')"
                    class="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-neutral-800/90 hover:bg-neutral-800 border border-neutral-700 text-neutral-200 font-black text-xs uppercase tracking-widest transition-colors"
                >
                    Kembali
                </button>
            </div>
        </div>

        <p class="mt-6 text-[10px] font-black uppercase tracking-[0.25em] text-neutral-500">
            V3RNET GLOBAL OTP CORE
        </p>
    </div>
</body>
</html>
