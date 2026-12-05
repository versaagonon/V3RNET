# Laporan Audit Keamanan & Performa — V3RNET

Tanggal Audit: **2026-12-05**  
Cakupan: `C:\Users\User\Documents\GITHUB VERSAAGONON\PROJECT BANG AL\LABTESTING\AUTOGACHA\V3RNET` (Backend Laravel 12, Konfigurasi, Middleware, Proxy Upstream, dan Frontend React/Inertia).

---

## Ringkasan Eksekutif

| Kategori | Critical | High | Medium | Low | Total |
|---|---:|---:|---:|---:|---:|
| Kerentanan Keamanan | 2 | 2 | 3 | 3 | **10** |
| Bottleneck Performa | - | 3 | 2 | - | **5** |

Semua temuan di bawah berasal langsung dari inspeksi kode sumber aplikasi dan log eksekusi server `php artisan serve`, beserta perbaikan defensif yang diterapkan.

---

## Bagian 1 — Temuan Kerentanan Keamanan (Critical → Low)

### [CRITICAL-02] Kebocoran Data Lintas Pengguna (*Cross-Tenant Number & OTP History Leak*)
- **Lokasi:** `app/Services/ZenexApiService.php` (`fetchOtps`), `app/Http/Controllers/ZenexController.php`, `resources/js/Pages/GetNumber/Index.tsx`
- **Deskripsi:** Seluruh akun (`User 1`, `User 2`, `Admin`) sebelumnya berbagi satu cache global OTP (`v3rnet_rolling_otps`) yang juga menggabungkan `riwayat/laporan.txt` dan `localStorage` browser tanpa isolasi `user_id`. Akibatnya, satu user dapat melihat nomor yang di-request user lain beserta kode/link login Telegram (`https://t.me/login/...`) milik user lain.
- **Perbaikan:**
  - Membuat tabel MySQL khusus per user (`user_numbers` dan `user_otps`) lengkap dengan relasi `user_id` (`foreignId -> users.id`).
  - `ZenexApiService::provisionNumberForUser()` mencatat kepemilikan setiap request nomor ke `user_numbers` berdasarkan `auth()->id()`.
  - `ZenexApiService::syncUpstreamOtpsToOwners()` memetakan OTP masuk **hanya** ke pemilik `UserNumber` yang sesuai (nomor dari luar web panel / `laporan.txt` tidak pernah dibocorkan ke user manapun).
  - Endpoint history (`/v3rnet/api/otps`, mark failed, delete number, mark read, clear history) dikunci ketat dengan `where('user_id', auth()->id())`, serta penyimpanan `localStorage` lama yang tercampur otomatis dibersihkan saat mount.

### [CRITICAL-01] Hardcoded Live API Key Fallback di Source Code
- **Lokasi:** `config/services.php` (baris 38–42)
- **Deskripsi:** Nilai default fallback `env('ZENEX_API_KEY', 'ZNX_...')` menanamkan API key upstream secara hardcoded di file konfigurasi PHP yang umumnya masuk version control.
- **Dampak:** Siapa pun yang memiliki akses baca ke source code atau backup arsip mendapatkan akses penuh kuota dan provisioning nomor upstream.
- **Perbaikan:** Menghapus fallback literal API key (`env('ZENEX_API_KEY', '')`), menambah validasi empty key pada `ZenexApiService`, serta menjadikan `V3RNET_ADMIN_EMAIL` / `V3RNET_ADMIN_PASSWORD` dapat diatur lewat `.env` pada `database/seeders/AdminSeeder.php`.

---

### [HIGH-01] Kebocoran Informasi Upstream, Exception Internal, & Data User Berlebihan
- **Lokasi:**
  - `app/Services/ZenexApiService.php` (`provisionNumber`, `fetchOtps`, `fetchActiveRanges`, `fetchGlobalBroadcast`)
  - `app/Http/Middleware/HandleInertiaRequests.php` (baris 34–36)
  - `app/Http/Controllers/UserController.php` (baris 15–17)
- **Deskripsi:**
  1. Pesan `$e->getMessage()` dari HTTP client gagal di `ZenexApiService` dikembalikan langsung ke JSON response browser, yang berpotensi membocorkan hostname/URL upstream atau detail koneksi internal.
  2. ID record upstream (`ZX_...`) dan pesan brand upstream bisa terekspos di JSON Network tab / UI.
  3. `HandleInertiaRequests::share()` menyebarkan seluruh objek model `User` pada setiap halaman Inertia, dan `UserController::index()` mengambil semua kolom tabel `users` tanpa pembatasan eksplisit.
- **Perbaikan:**
  1. Mengganti error JSON client dengan pesan generik aman dan mencatat error teknis hanya di server log (`Log::warning`).
  2. Menerapkan `maskUpstreamBranding()` dan `maskNid()` (`ZX_` → `V3R_`) di seluruh response `ZenexApiService`.
  3. Membatasi field user yang dikirim ke frontend (`id`, `name`, `email`, `phone_number`, `is_admin`, `expired_at`).

---

### [HIGH-02] Tidak Ada Rate Limiting (`throttle`) & Cache-Busting Amplification pada Proxy API
- **Lokasi:** `routes/web.php` (baris 26–29), `app/Http/Controllers/ZenexController.php` (baris 70–80)
- **Deskripsi:**
  1. Endpoint `/v3rnet/api/getnum`, `/v3rnet/api/otps`, `/v3rnet/api/console`, dan `/v3rnet/api/ranges` tidak memiliki middleware rate limiter (`throttle`). Pengguna terautentikasi atau sesi yang disalahgunakan dapat mengirim request provisioning atau polling tanpa batas.
  2. Parameter query `?fresh=1` langsung menghapus cache (`Cache::forget(...)`) pada setiap panggilan tanpa cooldown, sehingga request berulang memicu request sinkron ke upstream dan berisiko menyebabkan DoS lokal maupun rate-limit/ban di upstream.
- **Perbaikan:**
  1. Menambahkan middleware `throttle:30,1` pada `/v3rnet/api/getnum` dan `throttle:60,1` pada endpoint GET `/v3rnet/api/*`.
  2. Menambahkan cooldown lock global (10 detik) untuk `fresh=1` di `ZenexApiService` serta validasi input lebih ketat.

---

### [MEDIUM-01] Invalidation Sesi Tidak Lengkap Saat Akun Expired / Password Diubah
- **Lokasi:** `app/Http/Middleware/CheckAccountExpiry.php` (baris 18–21), `app/Http/Controllers/UserController.php` (baris 44–79)
- **Deskripsi:**
  1. Saat akun expired, `CheckAccountExpiry` hanya memanggil `auth()->logout()` tanpa `$request->session()->invalidate()` dan `$request->session()->regenerateToken()`, serta mengembalikan redirect HTML bahkan untuk request AJAX/JSON.
  2. Saat admin mengubah password atau menghapus user di `UserController`, record sesi user tersebut di tabel MySQL `sessions` tidak dihapus sehingga token sesi lama tetap bisa aktif sampai expiry alami.
  3. `UserController::store()` / `update()` sebelumnya hanya memakai validasi `min:8` alih-alih `Password::defaults()`, dan belum menjaga agar admin tidak memodifikasi/menghapus sesama akun admin tanpa proteksi.
- **Perbaikan:**
  1. Menambahkan `invalidate()` + `regenerateToken()` serta respons JSON `403` untuk request API/AJAX pada `CheckAccountExpiry`.
  2. Menghapus sesi aktif user di tabel `sessions` saat password diubah / user dihapus di `UserController`, menerapkan `Rules\Password::defaults()`, dan mencegah modifikasi/hapus akun sesama admin via endpoint user management biasa.

---

### [MEDIUM-02] Ketiadaan HTTP Security Headers
- **Lokasi:** `bootstrap/app.php` (middleware stack `web`)
- **Deskripsi:** Respons HTTP tidak menyertakan header perlindungan browser seperti `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, dan `Permissions-Policy`, sehingga rentan terhadap clickjacking (iframe embedding) dan MIME-type sniffing.
- **Perbaikan:** Menambahkan `SecurityHeadersMiddleware` pada grup `web` di `bootstrap/app.php`:
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`

---

### [MEDIUM-03] Pengaturan Cookie & Enkripsi Sesi Default Belum Diperketat
- **Lokasi:** `.env` (baris 36), `config/session.php` (baris 50, 172, 185, 202)
- **Deskripsi:** `SESSION_ENCRYPT=false` di `.env` menyebabkan payload sesi pada tabel `sessions` tidak terenkripsi di database, dan `SESSION_HTTP_ONLY` / `SESSION_SAME_SITE` bergantung pada fallback default.
- **Perbaikan:** Mengaktifkan `SESSION_ENCRYPT=true` di `.env` serta memastikan konfigurasi `http_only = true` dan `same_site = 'lax'` tetap aktif.

---

### [LOW-01] `APP_DEBUG=true` Aktif pada Environment Default
- **Lokasi:** `.env` (baris 4) dan `.env.example`
- **Deskripsi:** Saat `APP_DEBUG=true`, exception yang tidak tertangani dapat menampilkan stack trace, query SQL, path direktori server, dan variabel environment di respons HTTP.
- **Perbaikan:** Mengubah default `.env.example` dan `.env` ke `APP_DEBUG=false` (detail error tetap tercatat aman di `storage/logs/laravel.log`).

---

### [LOW-02] Artefak Dev Server (`public/hot`) Tertinggal
- **Lokasi:** `public/hot` (`http://[::1]:5173`)
- **Deskripsi:** Keberadaan file `public/hot` membuat helper `@vite` mencoba memuat script dari dev server port `5173` ketika Vite dev server tidak aktif, menyebabkan halaman gagal/lambat memuat asset atau bergantung ke endpoint dev lokal.
- **Perbaikan:** Menghapus `public/hot` setiap selesai build produksi `npm run build` agar aplikasi selalu memuat bundle `public/build` secara instan.

---

### [LOW-03] Endpoint Registrasi Controller Tidak Terpakai & Validasi Profil
- **Lokasi:** `app/Http/Controllers/Auth/RegisteredUserController.php`, `app/Http/Middleware/AdminMiddleware.php`
- **Deskripsi:** Route publik registrasi sudah dinonaktifkan di `routes/auth.php`, namun controller bawaan masih tersedia di codebase jika suatu saat route tidak sengaja diaktifkan tanpa kontrol admin. Selain itu `AdminMiddleware` langsung `abort(404)` tanpa pencatatan percobaan akses ilegal.
- **Perbaikan:** Menjaga `routes/auth.php` tetap tertutup dari registrasi publik dan mencatat warning log pada akses tidak sah di `AdminMiddleware`.

---

## Bagian 2 — Analisis Bottleneck Performa (10s–24s Hang)

Berdasarkan log server (`2026-12-05 20:55` – `21:03`):
- `/console` mencapai **13s – 24s**
- `/v3rnet/api/console` mencapai **13s – 24s**
- `/v3rnet/api/otps` mencapai **14s**
- `/get-number` mencapai **22s**
- Aset statis `/images/logo.png` ikut tertahan **16s**

### Akar Masalah
1. **Request Upstream Sinkron Sekuensial (`12s + 12s = 24s`) di `ZenexApiService::buildConsoleSnapshot()`:**  
   `fetchActiveRanges()` memakai `timeout(12)` lalu disusul secara berurutan oleh `fetchGlobalBroadcast()` dengan `timeout(12)`. Karena cache `v3rnet_global_broadcast` hanya berumur **5 detik** (sama persis dengan interval polling `5000ms` di `Console/Index.tsx`), hampir setiap polling memaksa server menunggu respons upstream secara sinkron hingga 13–24 detik.
2. **Blocking SSR pada Perpindahan Halaman Inertia (`ZenexController`):**  
   Route `/dashboard`, `/get-number`, `/console`, dan `/ranges` langsung memanggil API eksternal sebelum mengembalikan HTML/JSON Inertia, sehingga user tidak bisa berpindah halaman selama upstream lambat. Bahkan `/get-number` ikut memanggil `buildMasterRangeDirectory()` (24s) padahal halaman `GetNumber/Index.tsx` tidak pernah memakai prop `initialRanges`.
3. **Antrean Worker Tunggal pada `php artisan serve` di Windows:**  
   Di Windows, `php artisan serve` berjalan dengan 1 worker single-threaded. Ketika satu request `/v3rnet/api/console` terblokir 22 detik menunggu API eksternal, **seluruh request lain** (`/ranges`, `/users`, `/profile`, `/images/logo.png`, `/sw.js`) ikut mengantre di belakangnya.
4. **Polling `setInterval` Bertumpuk (Overlapping Requests) di Frontend:**  
   `Console/Index.tsx` (interval 5s), `Dashboard.tsx` (interval 10s), dan `GetNumber/Index.tsx` (interval 4s) terus menembak request baru tanpa mengecek apakah request sebelumnya masih berjalan (`inFlightRef`) atau apakah tab browser sedang aktif.
5. **Pembacaan Penuh `riwayat/laporan.txt` di `loadOtpsFromLocalHistory()`:**  
   `file($logPath)` memuat seluruh isi file log dari awal ke memori PHP pada setiap polling OTP hanya untuk mengambil 500 baris terakhir.

### Solusi yang Diterapkan
1. **Stale-While-Revalidate + Circuit Breaker + `Http::pool()` Paralel di `ZenexApiService`:**
   - Memisahkan cache data terakhir yang stabil (`*_stale`, TTL 30 menit) dengan cache freshness singkat (`active-ranges`: 60s, `global-broadcast`: 15s, `otps`: 4s).
   - Fetch `active-ranges` dan `global-broadcast` dijalankan **paralel** via `Http::pool()` dengan `connectTimeout(2)->timeout(4)` (maksimal 4 detik worst case, bukan 24 detik!).
   - Menambahkan **Circuit Breaker** (`v3rnet_upstream_backoff`, 20 detik): jika upstream timeout/error, request berikutnya langsung menyajikan data cache dalam `< 5ms` tanpa memblokir server.
   - Navigasi halaman Inertia (`dashboard`, `getNumber`, `console`, `ranges`) langsung melayani data cache yang ada (`cacheOnly = true` bila cache tersedia, atau fetch cepat maksimal 4s saat cold start) dan menghapus pemanggilan `buildMasterRangeDirectory()` yang tidak terpakai pada `getNumber()`.
   - Mengoptimalkan `loadOtpsFromLocalHistory()` agar hanya membaca 64 KB terakhir (`fseek`) dan di-cache berdasarkan `filemtime`.
2. **Anti-Stacking Polling Guard (`inFlightRef` + `visibilityState`):**
   - Menambahkan guard `inFlightRef`, timeout axios `8000ms`, dan cek `document.visibilityState === 'visible'` pada `Console/Index.tsx`, `Dashboard.tsx`, dan `GetNumber/Index.tsx`.
3. **Analitik Negara Hit Rate Tertinggi + Bendera SVG (`country-flag-icons`):**
   - Menambahkan agregasi `country_dist` (Top Negara dengan Hit Rate tertinggi, persentase, jumlah route/hit, dan kode ISO 2-huruf) di `ZenexApiService::buildConsoleSnapshot()` serta komponen `<CountryFlag />` berbasis SVG lokal (`country-flag-icons/react/3x2`) pada kartu `Carrier Dist.` dan feed di `Console/Index.tsx`.
