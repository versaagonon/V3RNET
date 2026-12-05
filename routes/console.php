<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('v3rnet:track-prefixes --once')
    ->everyThirtySeconds()
    ->withoutOverlapping(1)
    ->runInBackground();
