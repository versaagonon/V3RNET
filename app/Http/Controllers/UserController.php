<?php

namespace App\Http\Controllers;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Inertia\Inertia;
use Carbon\Carbon;

class UserController extends Controller
{
    public function index()
    {
        return Inertia::render('Users/Index', [
            'users' => User::where('id', '!=', auth()->id())->get()
        ]);
    }

    public function store(Request $request)
    {
        $request->validate([
            'name' => 'required|string|max:255',
            'email' => 'required|string|email|max:255|unique:users',
            'phone_number' => 'nullable|string|max:20',
            'password' => 'required|string|min:8',
            'duration' => 'required|string|in:7days,1month,3months,1year',
        ]);

        $expiry = $this->calculateExpiry($request->duration);

        User::create([
            'name' => $request->name,
            'email' => $request->email,
            'phone_number' => $request->phone_number,
            'password' => Hash::make($request->password),
            'expired_at' => $expiry,
            'is_admin' => false,
        ]);

        return redirect()->back()->with('success', 'User created successfully');
    }

    public function update(Request $request, User $user)
    {
        $request->validate([
            'name' => 'required|string|max:255',
            'email' => 'required|string|email|max:255|unique:users,email,' . $user->id,
            'phone_number' => 'nullable|string|max:20',
            'password' => 'nullable|string|min:8',
            'duration' => 'nullable|string|in:7days,1month,3months,1year,unchanged',
        ]);

        $user->name = $request->name;
        $user->email = $request->email;
        $user->phone_number = $request->phone_number;

        if ($request->password) {
            $user->password = Hash::make($request->password);
        }

        if ($request->duration && $request->duration !== 'unchanged') {
            $user->expired_at = $this->calculateExpiry($request->duration);
        }

        $user->save();

        return redirect()->back()->with('success', 'User updated successfully');
    }

    public function destroy(User $user)
    {
        if ($user->id === auth()->id()) {
            return redirect()->back()->with('error', 'You cannot delete yourself');
        }
        
        $user->delete();
        return redirect()->back()->with('success', 'User deleted successfully');
    }

    private function calculateExpiry($duration)
    {
        $now = Carbon::now();
        return match ($duration) {
            '7days' => $now->addDays(7),
            '1month' => $now->addMonth(),
            '3months' => $now->addMonths(3),
            '1year' => $now->addYear(),
            default => null,
        };
    }
}
