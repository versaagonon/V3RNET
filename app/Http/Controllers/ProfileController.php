<?php

namespace App\Http\Controllers;

use App\Http\Requests\ProfileUpdateRequest;
use App\Support\UserTimezone;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Redirect;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;

class ProfileController extends Controller
{
    /**
     * Display the user's profile form.
     */
    public function edit(Request $request): Response
    {
        return Inertia::render('Profile/Edit', [
            'mustVerifyEmail' => $request->user() instanceof MustVerifyEmail,
            'status' => session('status'),
        ]);
    }

    /**
     * Update the user's profile information.
     */
    public function update(ProfileUpdateRequest $request): RedirectResponse
    {
        $validated = $request->validated();
        $requestedTz = $validated['timezone'] ?? null;
        unset($validated['timezone']);

        $user = $request->user();
        $user->fill($validated);

        if ($user->isDirty('email')) {
            $user->email_verified_at = null;
        }

        $user->save();

        if (is_string($requestedTz) && $requestedTz !== '') {
            UserTimezone::saveForUser($user, $requestedTz, $request);
        }

        return Redirect::route('profile.edit');
    }

    /**
     * Update the user's preferred operational timezone (supports Inertia & JSON AJAX).
     */
    public function updateTimezone(Request $request): RedirectResponse|JsonResponse
    {
        $validated = $request->validate([
            'timezone' => ['required', 'string', 'max:64', 'timezone:all'],
        ]);

        $tz = UserTimezone::saveForUser($request->user(), $validated['timezone'], $request);

        if ($request->expectsJson() && ! $request->header('X-Inertia')) {
            return response()->json([
                'ok' => true,
                'timezone' => $tz,
                'timezone_meta' => UserTimezone::meta($tz),
            ]);
        }

        return Redirect::back()->with('status', 'timezone-updated');
    }

    /**
     * Upload or replace the user's profile avatar (max 5MB).
     */
    public function updateAvatar(Request $request): RedirectResponse
    {
        $request->validate([
            'avatar' => [
                'required',
                'image',
                'mimes:jpg,jpeg,png,webp',
                'dimensions:min_width=32,min_height=32,max_width=2048,max_height=2048',
                'max:2048',
            ],
        ]);

        $user = $request->user();
        $file = $request->file('avatar');

        $directory = public_path('avatars');
        if (! File::isDirectory($directory)) {
            File::makeDirectory($directory, 0755, true);
        }
        $htaccessPath = $directory . DIRECTORY_SEPARATOR . '.htaccess';
        if (! File::exists($htaccessPath)) {
            @File::put(
                $htaccessPath,
                "Options -Indexes -ExecCGI\n<FilesMatch \"\\.(php|php[0-9]|phtml|phar|pl|py|cgi|sh|html|htm|svg|js)$\">\n    Require all denied\n</FilesMatch>\n"
            );
        }

        if ($user->avatar_path) {
            $oldRelative = ltrim((string) $user->avatar_path, '/');
            if (str_starts_with($oldRelative, 'avatars/')) {
                $oldPath = public_path($oldRelative);
                if (File::exists($oldPath)) {
                    File::delete($oldPath);
                }
            }
        }

        $rawExt = strtolower((string) ($file->extension() ?: $file->guessExtension() ?: 'png'));
        $extension = in_array($rawExt, ['jpg', 'jpeg', 'png', 'webp'], true) ? $rawExt : 'png';
        $filename = sprintf('user_%d_%s.%s', $user->id, Str::random(16), $extension);
        $file->move($directory, $filename);

        $user->avatar_path = 'avatars/' . $filename;
        $user->save();

        return Redirect::route('profile.edit')->with('status', 'avatar-updated');
    }

    /**
     * Remove the user's profile avatar.
     */
    public function destroyAvatar(Request $request): RedirectResponse
    {
        $user = $request->user();

        if ($user->avatar_path) {
            $oldRelative = ltrim((string) $user->avatar_path, '/');
            if (str_starts_with($oldRelative, 'avatars/')) {
                $oldPath = public_path($oldRelative);
                if (File::exists($oldPath)) {
                    File::delete($oldPath);
                }
            }
            $user->avatar_path = null;
            $user->save();
        }

        return Redirect::route('profile.edit')->with('status', 'avatar-removed');
    }

    /**
     * Delete the user's account.
     */
    public function destroy(Request $request): RedirectResponse
    {
        $request->validate([
            'password' => ['required', 'current_password'],
        ]);

        $user = $request->user();

        if ($user->avatar_path) {
            $oldRelative = ltrim((string) $user->avatar_path, '/');
            if (str_starts_with($oldRelative, 'avatars/')) {
                $oldPath = public_path($oldRelative);
                if (File::exists($oldPath)) {
                    File::delete($oldPath);
                }
            }
        }

        Auth::logout();

        $user->delete();

        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return Redirect::to('/');
    }
}
