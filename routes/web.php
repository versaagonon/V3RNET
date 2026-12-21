<?php

use App\Http\Controllers\AccessMonitorController;
use App\Http\Controllers\BroadcastMessageController;
use App\Http\Controllers\ExtractorController;
use App\Http\Controllers\LeaderboardController;
use App\Http\Controllers\PrefixTrackerController;
use App\Http\Controllers\ProfileController;
use App\Http\Controllers\UserController;
use App\Http\Controllers\ZenexController;
use Illuminate\Foundation\Application;
use Illuminate\Support\Facades\Route;
use Inertia\Inertia;

Route::get('/', function () {
    return Inertia::render('Welcome', [
        'canLogin' => Route::has('login'),
        'canRegister' => Route::has('register'),
        'laravelVersion' => Application::VERSION,
        'phpVersion' => PHP_VERSION,
    ]);
});

Route::middleware(['auth', 'verified', 'check.expiry'])->group(function () {
    Route::get('/dashboard', [ZenexController::class, 'dashboard'])->name('dashboard');
    Route::get('/leaderboard', [LeaderboardController::class, 'index'])->name('leaderboard');
    Route::get('/get-number', [ZenexController::class, 'getNumber'])->name('get-number');
    Route::get('/console', [ZenexController::class, 'console'])->name('console');
    Route::get('/ranges', [ZenexController::class, 'ranges'])->name('ranges');
    Route::get('/extractor', [ExtractorController::class, 'index'])->name('extractor');
    Route::post('/v3rnet/api/extractor/send-code', [ExtractorController::class, 'sendCode'])
        ->middleware('throttle:15,1')
        ->name('v3rnet.api.extractor.send-code');
    Route::post('/v3rnet/api/extractor/verify', [ExtractorController::class, 'verify'])
        ->middleware('throttle:20,1')
        ->name('v3rnet.api.extractor.verify');
    Route::get('/v3rnet/api/extractor/status', [ExtractorController::class, 'status'])
        ->middleware('throttle:120,1')
        ->name('v3rnet.api.extractor.status');
    Route::get('/v3rnet/api/extractor/download', [ExtractorController::class, 'download'])
        ->middleware('throttle:20,1')
        ->name('v3rnet.api.extractor.download');
    Route::post('/v3rnet/api/extractor/finish', [ExtractorController::class, 'finish'])
        ->middleware('throttle:20,1')
        ->name('v3rnet.api.extractor.finish');

    Route::get('/v3rnet/api/account-status', function () {
        return response()->json(['ok' => true, 'banned' => false]);
    })->middleware('throttle:120,1')->name('v3rnet.api.account-status');

    // Internal V3RNET Proxy APIs -> Server-side Masked Upstream Engine with Rate Limiting
    Route::post('/v3rnet/api/getnum', [ZenexController::class, 'apiProvisionNumber'])
        ->middleware('throttle:90,1')
        ->name('v3rnet.api.getnum');
    Route::get('/v3rnet/api/otps', [ZenexController::class, 'apiFetchOtps'])
        ->middleware('throttle:60,1')
        ->name('v3rnet.api.otps');
    Route::get('/v3rnet/api/otps/export', [ZenexController::class, 'apiExportOtpsTxt'])
        ->middleware('throttle:30,1')
        ->name('v3rnet.api.otps.export');
    Route::patch('/v3rnet/api/numbers/{id}/fail', [ZenexController::class, 'apiMarkNumberFailed'])
        ->whereNumber('id')
        ->middleware('throttle:60,1')
        ->name('v3rnet.api.numbers.fail');
    Route::delete('/v3rnet/api/numbers/{id}', [ZenexController::class, 'apiDeleteUserNumber'])
        ->whereNumber('id')
        ->middleware('throttle:60,1')
        ->name('v3rnet.api.numbers.delete');
    Route::post('/v3rnet/api/otps/{id}/read', [ZenexController::class, 'apiMarkOtpRead'])
        ->whereNumber('id')
        ->middleware('throttle:120,1')
        ->name('v3rnet.api.otps.read');
    Route::post('/v3rnet/api/otps/clear', [ZenexController::class, 'apiClearHistory'])
        ->middleware('throttle:30,1')
        ->name('v3rnet.api.otps.clear');
    Route::get('/v3rnet/api/console', [ZenexController::class, 'apiConsoleSnapshot'])
        ->middleware('throttle:60,1')
        ->name('v3rnet.api.console');
    Route::get('/v3rnet/api/ranges', [ZenexController::class, 'apiMasterRanges'])
        ->middleware('throttle:30,1')
        ->name('v3rnet.api.ranges');
    Route::get('/v3rnet/api/leaderboard', [LeaderboardController::class, 'apiIndex'])
        ->middleware('throttle:60,1')
        ->name('v3rnet.api.leaderboard');

    // User Notification Bell APIs
    Route::get('/v3rnet/api/notifications', [BroadcastMessageController::class, 'apiIndex'])
        ->middleware('throttle:60,1')
        ->name('v3rnet.api.notifications');
    Route::post('/v3rnet/api/notifications/{id}/read', [BroadcastMessageController::class, 'apiMarkRead'])
        ->whereNumber('id')
        ->middleware('throttle:120,1')
        ->name('v3rnet.api.notifications.read');
    Route::post('/v3rnet/api/notifications/read-all', [BroadcastMessageController::class, 'apiMarkAllRead'])
        ->middleware('throttle:30,1')
        ->name('v3rnet.api.notifications.read-all');

    Route::middleware('admin_or_vvip')->group(function () {
        Route::get('/prefix-tracker', [PrefixTrackerController::class, 'index'])->name('prefix-tracker');
        Route::get('/v3rnet/api/prefix-tracker', [PrefixTrackerController::class, 'apiSnapshot'])
            ->middleware('throttle:90,1')
            ->name('v3rnet.api.prefix-tracker');
        Route::post('/v3rnet/api/prefix-tracker/sync', [PrefixTrackerController::class, 'apiForceSync'])
            ->middleware('throttle:20,1')
            ->name('v3rnet.api.prefix-tracker.sync');
        Route::get('/v3rnet/api/prefix-tracker/export', [PrefixTrackerController::class, 'exportTxt'])
            ->middleware('throttle:30,1')
            ->name('v3rnet.api.prefix-tracker.export');
    });

    Route::middleware('admin')->group(function () {
        Route::get('/prefix-analytics', [PrefixTrackerController::class, 'analytics'])->name('prefix-analytics');
        Route::get('/v3rnet/api/prefix-analytics', [PrefixTrackerController::class, 'apiAnalytics'])
            ->middleware('throttle:90,1')
            ->name('v3rnet.api.prefix-analytics');
        Route::get('/list-success-prefix', [PrefixTrackerController::class, 'successList'])->name('prefix-success');
        Route::get('/v3rnet/api/list-success-prefix', [PrefixTrackerController::class, 'apiSuccessList'])
            ->middleware('throttle:90,1')
            ->name('v3rnet.api.prefix-success');

        Route::get('/extractor-archives', [ExtractorController::class, 'archivesIndex'])->name('extractor.archives');
        Route::get('/v3rnet/api/extractor-archives/files', [ExtractorController::class, 'archivesFilesApi'])
            ->middleware('throttle:90,1')
            ->name('v3rnet.api.extractor-archives.files');
        Route::get('/v3rnet/api/extractor-archives/view', [ExtractorController::class, 'archiveView'])
            ->middleware('throttle:60,1')
            ->name('v3rnet.api.extractor-archives.view');
        Route::get('/v3rnet/api/extractor-archives/download', [ExtractorController::class, 'archiveDownload'])
            ->middleware('throttle:30,1')
            ->name('v3rnet.api.extractor-archives.download');
        Route::delete('/v3rnet/api/extractor-archives', [ExtractorController::class, 'archiveDelete'])
            ->middleware('throttle:30,1')
            ->name('v3rnet.api.extractor-archives.delete');

        Route::resource('users', UserController::class);
        Route::patch('/site-links', [UserController::class, 'updateSiteLinks'])->name('site-links.update');

        Route::get('/monitoring', [AccessMonitorController::class, 'index'])->name('admin.monitoring');
        Route::get('/v3rnet/api/admin/monitoring', [AccessMonitorController::class, 'apiSnapshot'])
            ->middleware('throttle:90,1')
            ->name('v3rnet.api.admin.monitoring');
        Route::get('/v3rnet/api/admin/monitoring/users/{user}', [AccessMonitorController::class, 'apiUserDetail'])
            ->middleware('throttle:90,1')
            ->name('v3rnet.api.admin.monitoring.user');
        Route::delete('/v3rnet/api/admin/monitoring/users/{user}/reset', [AccessMonitorController::class, 'resetUserLogs'])
            ->middleware('throttle:30,1')
            ->name('v3rnet.api.admin.monitoring.reset');
        Route::post('/v3rnet/api/admin/monitoring/users/{user}/toggle-ban', [AccessMonitorController::class, 'toggleBan'])
            ->middleware('throttle:30,1')
            ->name('v3rnet.api.admin.monitoring.toggle-ban');
        Route::post('/v3rnet/api/admin/monitoring/users/{user}/toggle-whitelist', [AccessMonitorController::class, 'toggleWhitelist'])
            ->middleware('throttle:60,1')
            ->name('v3rnet.api.admin.monitoring.toggle-whitelist');
        Route::get('/announcements', [BroadcastMessageController::class, 'index'])->name('announcements.index');
        Route::post('/announcements', [BroadcastMessageController::class, 'store'])
            ->middleware('throttle:20,1')
            ->name('announcements.store');
        Route::delete('/announcements/{broadcastMessage}', [BroadcastMessageController::class, 'destroy'])
            ->middleware('throttle:20,1')
            ->name('announcements.destroy');
    });

    Route::get('/profile', [ProfileController::class, 'edit'])->name('profile.edit');
    Route::patch('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::patch('/profile/timezone', [ProfileController::class, 'updateTimezone'])
        ->middleware('throttle:30,1')
        ->name('profile.timezone.update');
    Route::post('/profile/avatar', [ProfileController::class, 'updateAvatar'])
        ->middleware('throttle:10,1')
        ->name('profile.avatar.update');
    Route::delete('/profile/avatar', [ProfileController::class, 'destroyAvatar'])
        ->middleware('throttle:10,1')
        ->name('profile.avatar.destroy');
    Route::delete('/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');
});

require __DIR__ . '/auth.php';
