<?php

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
    Route::get('/get-number', [ZenexController::class, 'getNumber'])->name('get-number');
    Route::get('/console', [ZenexController::class, 'console'])->name('console');
    Route::get('/ranges', [ZenexController::class, 'ranges'])->name('ranges');

    // Internal V3RNET Proxy APIs -> Zenex Core Engine V4.0
    Route::post('/v3rnet/api/getnum', [ZenexController::class, 'apiProvisionNumber'])->name('v3rnet.api.getnum');
    Route::get('/v3rnet/api/otps', [ZenexController::class, 'apiFetchOtps'])->name('v3rnet.api.otps');
    Route::get('/v3rnet/api/console', [ZenexController::class, 'apiConsoleSnapshot'])->name('v3rnet.api.console');
    Route::get('/v3rnet/api/ranges', [ZenexController::class, 'apiMasterRanges'])->name('v3rnet.api.ranges');

    Route::middleware('admin')->group(function () {
        Route::resource('users', UserController::class);
    });

    Route::get('/profile', [ProfileController::class, 'edit'])->name('profile.edit');
    Route::patch('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::delete('/profile', [ProfileController::class, 'destroy'])->name('profile.destroy');
});

require __DIR__ . '/auth.php';
