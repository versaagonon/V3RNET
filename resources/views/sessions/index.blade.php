@extends('layouts.app')

@section('content')
<div class="card">
    <h2 class="card-title">> INITIALIZE NEW SESSION</h2>
    <form action="/sessions" method="POST">
        @csrf
        <div style="display: flex; gap: 10px;">
            <input type="text" name="name" placeholder="Session Name (e.g. Account 01)" required>
            <input type="text" name="session_id" placeholder="Unique ID (e.g. acc_01)" required>
            <button type="submit">CREATE</button>
        </div>
    </form>
</div>

<div class="card">
    <h2 class="card-title">> ACTIVE SESSIONS</h2>
    <table>
        <thead>
            <tr>
                <th>NAME</th>
                <th>SESSION ID</th>
                <th>STATUS</th>
                <th>LAST ACTIVE</th>
                <th>ACTIONS</th>
            </tr>
        </thead>
        <tbody>
            @foreach($sessions as $session)
            <tr>
                <td>{{ $session->name }}</td>
                <td>{{ $session->session_id }}</td>
                <td>
                    <span class="status status-{{ $session->status }}">
                        {{ $session->status }}
                    </span>
                </td>
                <td>{{ $session->last_active ?? 'NEVER' }}</td>
                <td>
                    @if($session->status == 'qr' && $session->qr_data)
                        <button type="button" data-qr="{{ $session->qr_data }}" data-sid="{{ $session->session_id }}" onclick="showQR(this.dataset.qr, this.dataset.sid)" style="background-color: var(--accent-color);">SHOW QR</button>
                    @endif
                    <form action="/sessions/{{ $session->id }}" method="POST" style="display:inline;">
                        @csrf
                        @method('DELETE')
                        <button type="submit" class="btn-danger">DELETE</button>
                    </form>
                </td>
            </tr>
            @endforeach
        </tbody>
    </table>
</div>

<div id="qrModal" style="display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.8); z-index:1000; justify-content:center; align-items:center;">
    <div style="background:white; padding:20px; border-radius:8px; text-align:center;">
        <h3 style="color:black;">SCAN THIS QR</h3>
        <img id="qrImage" src="" alt="QR Code" style="width:300px; height:300px;">
        <br><br>
        <button onclick="closeQR()" style="background: #333;">CLOSE</button>
    </div>
</div>

<script>
    let pollInterval;

    function showQR(src, sessionId) {
        document.getElementById('qrImage').src = src;
        document.getElementById('qrModal').style.display = 'flex';
        
        // Start polling
        if (pollInterval) clearInterval(pollInterval);
        pollInterval = setInterval(() => {
            fetch(`/api/wa/status/${sessionId}`)
                .then(res => res.json())
                .then(data => {
                    if (data.status === 'connected') {
                        clearInterval(pollInterval);
                        closeQR();
                        Swal.fire({
                            title: 'ACCESS GRANTED',
                            text: 'WhatsApp successfully connected!',
                            icon: 'success',
                            background: '#161b22',
                            color: '#238636',
                            confirmButtonColor: '#238636'
                        }).then(() => {
                            window.location.reload();
                        });
                    }
                });
        }, 2000);
    }

    function closeQR() {
        document.getElementById('qrModal').style.display = 'none';
        if (pollInterval) clearInterval(pollInterval);
    }
</script>
@endsection
