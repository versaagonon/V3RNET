<!DOCTYPE html>
<html lang="id" class="dark">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#0a0a0a">
    <title>404 Not Found — V3RNET</title>
    <link rel="icon" type="image/png" href="/images/logo.png">
    <style>
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        html, body {
            min-height: 100dvh;
            background-color: #0a0a0a;
            color: #ffffff;
            font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            -webkit-font-smoothing: antialiased;
        }
        body {
            position: relative;
            overflow-x: hidden;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 2.5rem 1rem;
        }
        .bg-layer {
            position: fixed;
            inset: 0;
            z-index: 0;
            pointer-events: none;
        }
        .bg-layer img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            opacity: 0.78;
        }
        .bg-overlay {
            position: absolute;
            inset: 0;
            background: radial-gradient(circle at 50% 42%, rgba(132, 204, 22, 0.08) 0%, rgba(10, 10, 10, 0.42) 52%, rgba(10, 10, 10, 0.72) 100%);
        }
        .wrap {
            position: relative;
            z-index: 10;
            width: 100%;
            max-width: 30rem;
            display: flex;
            flex-direction: column;
            align-items: center;
        }
        .brand {
            display: inline-flex;
            align-items: center;
            gap: 0.65rem;
            margin-bottom: 1.75rem;
            text-decoration: none;
        }
        .brand img {
            width: 2.25rem;
            height: 2.25rem;
            object-fit: contain;
        }
        .brand-text {
            color: #ffffff;
            font-size: 1.75rem;
            font-weight: 900;
            font-style: italic;
            letter-spacing: -0.05em;
            text-transform: uppercase;
            line-height: 1;
        }
        .brand-text span { color: #84cc16; }
        .card {
            position: relative;
            overflow: hidden;
            isolation: isolate;
            width: 100%;
            border-radius: 30px;
            background: linear-gradient(145deg, rgba(255, 255, 255, 0.11) 0%, rgba(23, 23, 23, 0.48) 42%, rgba(12, 12, 12, 0.56) 100%);
            border: 1px solid rgba(255, 255, 255, 0.18);
            -webkit-backdrop-filter: blur(24px) saturate(175%) contrast(1.08);
            backdrop-filter: blur(24px) saturate(175%) contrast(1.08);
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(255, 255, 255, 0.05), inset 0 1px 1px rgba(255, 255, 255, 0.32), inset 0 -1px 1px rgba(255, 255, 255, 0.08);
            padding: 2.25rem 1.75rem;
            text-align: center;
        }
        .card::before {
            content: "";
            position: absolute;
            inset: 0;
            pointer-events: none;
            border-radius: inherit;
            background: radial-gradient(120% 60% at 50% 0%, rgba(255, 255, 255, 0.16) 0%, rgba(255, 255, 255, 0) 60%);
        }
        .card > * {
            position: relative;
            z-index: 1;
        }
        .badge {
            display: inline-flex;
            align-items: center;
            padding: 0.35rem 0.9rem;
            border-radius: 9999px;
            background: rgba(132, 204, 22, 0.14);
            border: 1px solid rgba(163, 230, 53, 0.38);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
            color: #a3e635;
            font-size: 10px;
            font-weight: 900;
            letter-spacing: 0.2em;
            text-transform: uppercase;
            margin-bottom: 1rem;
        }
        .code {
            font-size: 4.5rem;
            font-weight: 900;
            font-style: italic;
            letter-spacing: -0.05em;
            line-height: 1;
            color: #ffffff;
            user-select: none;
        }
        .code span { color: #84cc16; }
        .title {
            margin-top: 0.85rem;
            font-size: 1.2rem;
            font-weight: 900;
            font-style: italic;
            letter-spacing: -0.02em;
            text-transform: uppercase;
            color: #ffffff;
        }
        .desc {
            margin: 0.6rem auto 0;
            max-width: 22rem;
            font-size: 0.8rem;
            line-height: 1.55;
            color: #d4d4d4;
        }
        .actions {
            margin-top: 1.75rem;
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: center;
            gap: 0.75rem;
        }
        .btn-primary {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 0.8rem 1.55rem;
            border-radius: 9999px;
            background: #84cc16;
            color: #0a0a0a;
            font-size: 0.75rem;
            font-weight: 900;
            letter-spacing: 0.15em;
            text-transform: uppercase;
            text-decoration: none;
            box-shadow: 0 10px 26px rgba(132, 204, 22, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.45);
            transition: background-color 0.15s ease, transform 0.15s ease;
        }
        .btn-primary:hover { background: #a3e635; }
        .btn-primary:active { transform: scale(0.98); }
        .btn-secondary {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 0.8rem 1.35rem;
            border-radius: 9999px;
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.2);
            -webkit-backdrop-filter: blur(14px) saturate(150%);
            backdrop-filter: blur(14px) saturate(150%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22);
            color: #f5f5f5;
            font-size: 0.75rem;
            font-weight: 900;
            letter-spacing: 0.15em;
            text-transform: uppercase;
            cursor: pointer;
            transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
        }
        .btn-secondary:hover {
            background: rgba(255, 255, 255, 0.15);
            border-color: rgba(255, 255, 255, 0.32);
        }
        .btn-secondary:active { transform: scale(0.98); }
        .foot {
            margin-top: 1.5rem;
            font-size: 10px;
            font-weight: 900;
            letter-spacing: 0.25em;
            text-transform: uppercase;
            color: #737373;
        }
        @media (min-width: 640px) {
            .card { padding: 2.5rem 2.5rem; }
            .code { font-size: 5.25rem; }
        }
    </style>
</head>
<body>
    <div class="bg-layer">
        <img src="/images/background/login2.gif" alt="V3RNET Background">
        <div class="bg-overlay"></div>
    </div>

    <div class="wrap">
        <a href="{{ url('/') }}" class="brand">
            <img src="/images/logo.png" alt="V3RNET Logo">
            <span class="brand-text">V3R<span>NET</span></span>
        </a>

        <div class="card">
            <div class="badge">ERROR 404 • ROUTE NOT FOUND</div>
            <div class="code">4<span>0</span>4</div>
            <h1 class="title">HALAMAN TIDAK DITEMUKAN</h1>
            <p class="desc">
                Rute atau halaman yang Anda tuju tidak tersedia, sudah dipindahkan, atau URL salah ketik.
            </p>

            <div class="actions">
                <a href="{{ url('/dashboard') }}" class="btn-primary">Ke Dashboard</a>
                <button
                    type="button"
                    class="btn-secondary"
                    onclick="window.history.length > 1 ? window.history.back() : (window.location.href='{{ url('/') }}')"
                >
                    Kembali
                </button>
            </div>
        </div>

        <p class="foot">V3RNET GLOBAL OTP CORE</p>
    </div>
</body>
</html>
