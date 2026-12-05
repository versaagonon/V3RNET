@extends('layouts.app')

@section('content')
<div class="card">
    <h2 class="card-title">> LAUNCH BROADCAST</h2>
    <form id="broadcastForm">
        @csrf
        <label for="session_id">SELECT SENDER SESSION:</label>
        <select name="session_id" required>
            <option value="">-- SELECT ACTIVE SESSION --</option>
            @foreach($sessions as $session)
                <option value="{{ $session->session_id }}">{{ $session->name }} ({{ $session->session_id }})</option>
            @endforeach
        </select>

        <label for="numbers">TARGET NUMBERS (ONE PER LINE OR COMMA SEPARATED):</label>
        <textarea name="numbers" rows="10" placeholder="628123456789&#10;628987654321" required></textarea>

        <label for="message">MESSAGE CONTENT:</label>
        <textarea name="message" rows="5" placeholder="Enter your message here..." required></textarea>

        <button type="submit" id="submitBtn">EXECUTE BROADCAST</button>
    </form>
</div>

<div class="card">
    <h2 class="card-title">> BROADCAST ACTIVITY LOG (RECENT 100)</h2>
    <table>
        <thead>
            <tr>
                <th>TIMESTAMP</th>
                <th>SENDER</th>
                <th>TARGET</th>
                <th>STATUS</th>
                <th>RESULT</th>
            </tr>
        </thead>
        <tbody>
            @foreach($logs as $log)
            <tr>
                <td>{{ $log->created_at }}</td>
                <td>{{ $log->session_id }}</td>
                <td>{{ $log->target_number }}</td>
                <td>
                    <span class="status status-{{ $log->status }}">
                        {{ $log->status }}
                    </span>
                </td>
                <td>{{ $log->error_message ?? 'SUCCESS' }}</td>
            </tr>
            @endforeach
        </tbody>
    </table>
</div>

<script>
    document.getElementById('broadcastForm').addEventListener('submit', function(e) {
        e.preventDefault();
        
        const formData = new FormData(this);
        const submitBtn = document.getElementById('submitBtn');
        
        Swal.fire({
            title: 'SPOOFING PROTOCOL INITIATED',
            text: 'Broadcasting messages... Do not close this window.',
            icon: 'info',
            allowOutsideClick: false,
            showConfirmButton: false,
            background: '#161b22',
            color: '#58a6ff',
            didOpen: () => {
                Swal.showLoading();
            }
        });

        fetch('/broadcast', {
            method: 'POST',
            body: formData,
            headers: {
                'X-Requested-With': 'XMLHttpRequest'
            }
        })
        .then(res => res.json())
        .then(data => {
            if (data.status === 'success') {
                Swal.fire({
                    title: 'MISSION ACCOMPLISHED',
                    text: data.message,
                    icon: 'success',
                    background: '#161b22',
                    color: '#238636',
                    confirmButtonColor: '#238636'
                }).then(() => {
                    window.location.reload();
                });
            } else {
                throw new Error(data.message || 'Transmission failed.');
            }
        })
        .catch(err => {
            Swal.fire({
                title: 'CRITICAL FAILURE',
                text: err.message,
                icon: 'error',
                background: '#161b22',
                color: '#da3633',
                confirmButtonColor: '#da3633'
            });
        });
    });
</script>
@endsection
