<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{ config('app.name', '411Blaster') }}</title>
    <link href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;700&display=swap" rel="stylesheet">
    <script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>
    <style>
        :root {
            --bg-color: #0d1117;
            --container-bg: #161b22;
            --text-color: #c9d1d9;
            --primary-color: #238636;
            --accent-color: #58a6ff;
            --danger-color: #da3633;
            --border-color: #30363d;
        }

        body {
            background-color: var(--bg-color);
            color: var(--text-color);
            font-family: 'Fira Code', monospace;
            margin: 0;
            padding: 0;
        }

        nav {
            background-color: var(--container-bg);
            padding: 1rem 2rem;
            border-bottom: 2px solid var(--primary-color);
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        nav h1 {
            color: var(--primary-color);
            margin: 0;
            font-size: 1.5rem;
            text-transform: uppercase;
            letter-spacing: 2px;
        }

        nav a {
            color: var(--text-color);
            text-decoration: none;
            margin-left: 1.5rem;
            font-weight: 500;
        }

        nav a:hover {
            color: var(--primary-color);
        }

        .container {
            max-width: 1200px;
            margin: 2rem auto;
            padding: 0 1rem;
        }

        .card {
            background-color: var(--container-bg);
            border: 1px solid var(--border-color);
            border-radius: 8px;
            padding: 1.5rem;
            margin-bottom: 2rem;
        }

        .card-title {
            color: var(--accent-color);
            margin-top: 0;
            border-bottom: 1px solid var(--border-color);
            padding-bottom: 0.5rem;
            margin-bottom: 1.5rem;
        }

        input, textarea, select {
            background-color: #0d1117;
            border: 1px solid var(--border-color);
            color: white;
            padding: 0.8rem;
            border-radius: 4px;
            width: 100%;
            box-sizing: border-box;
            margin-bottom: 1rem;
            font-family: 'Fira Code', monospace;
        }

        button {
            background-color: var(--primary-color);
            color: white;
            border: none;
            padding: 0.8rem 1.5rem;
            border-radius: 4px;
            cursor: pointer;
            font-weight: bold;
            text-transform: uppercase;
        }

        button:hover {
            opacity: 0.9;
        }

        .btn-danger { background-color: var(--danger-color); }

        table {
            width: 100%;
            border-collapse: collapse;
        }

        th, td {
            text-align: left;
            padding: 1rem;
            border-bottom: 1px solid var(--border-color);
        }

        th { color: var(--accent-color); }

        .status {
            padding: 0.3rem 0.6rem;
            border-radius: 4px;
            font-size: 0.8rem;
            text-transform: uppercase;
        }

        .status-connected { background-color: var(--primary-color); }
        .status-disconnected { background-color: var(--danger-color); }
        .status-qr { background-color: #f1e05a; color: black; }

        .alert {
            padding: 1rem;
            border-radius: 4px;
            margin-bottom: 1rem;
        }
        .alert-success { background-color: rgba(35, 134, 54, 0.2); border: 1px solid var(--primary-color); }
    </style>
</head>
<body>
    <nav>
        <h1>[✔] {{ config('app.name') }}</h1>
        <div>
            <a href="/sessions">> SESSIONS</a>
            <a href="/broadcast">> BROADCAST</a>
        </div>
    </nav>

    <div class="container">
        @if(session('success'))
            <div class="alert alert-success">
                > {{ session('success') }}
            </div>
        @endif

        @yield('content')
    </div>
</body>
</html>
