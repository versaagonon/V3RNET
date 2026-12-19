<?php

namespace App\Http\Controllers;

use App\Models\BroadcastMessage;
use App\Models\BroadcastMessageRead;
use App\Models\User;
use App\Support\RealtimeBridge;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Inertia\Inertia;
use Inertia\Response;

class BroadcastMessageController extends Controller
{
    public static function buildPayloadForUser(?User $user): array
    {
        if (! $user) {
            return [
                'unread_count' => 0,
                'items' => [],
            ];
        }

        try {
            if (! Schema::hasTable('broadcast_messages') || ! Schema::hasTable('broadcast_message_reads')) {
                return [
                    'unread_count' => 0,
                    'items' => [],
                ];
            }

            $userId = (int) $user->id;

            $unreadCount = BroadcastMessage::query()
                ->visibleTo($user)
                ->whereDoesntHave('reads', static fn ($q) => $q->where('user_id', $userId))
                ->count();

            $readMessageIds = BroadcastMessageRead::where('user_id', $userId)
                ->pluck('broadcast_message_id')
                ->all();
            $readFlip = array_flip($readMessageIds);

            $messages = BroadcastMessage::query()
                ->visibleTo($user)
                ->with('sender:id,name,username')
                ->orderByDesc('is_pinned')
                ->orderByDesc('id')
                ->limit(40)
                ->get();

            $items = $messages->map(static function (BroadcastMessage $msg) use ($readFlip) {
                return [
                    'id' => $msg->id,
                    'title' => $msg->title,
                    'body' => $msg->body,
                    'category' => $msg->category ?: 'info',
                    'target_audience' => $msg->target_audience ?: 'all',
                    'is_pinned' => (bool) $msg->is_pinned,
                    'is_read' => isset($readFlip[$msg->id]),
                    'sender_name' => $msg->sender?->name ?? 'V3RNET Core',
                    'created_at_iso' => $msg->created_at?->toIso8601String(),
                    'created_ts' => $msg->created_at ? ($msg->created_at->getTimestamp() * 1000) : 0,
                ];
            })->values()->all();

            return [
                'unread_count' => $unreadCount,
                'items' => $items,
            ];
        } catch (\Throwable) {
            return [
                'unread_count' => 0,
                'items' => [],
            ];
        }
    }

    public static function buildAdminAnnouncementsPayload(): array
    {
        $totalRecipients = User::count();

        $messages = BroadcastMessage::query()
            ->with('sender:id,name,username')
            ->withCount('reads')
            ->orderByDesc('is_pinned')
            ->orderByDesc('id')
            ->limit(100)
            ->get()
            ->map(static fn (BroadcastMessage $m) => [
                'id' => $m->id,
                'title' => $m->title,
                'body' => $m->body,
                'category' => $m->category ?: 'info',
                'target_audience' => $m->target_audience ?: 'all',
                'is_pinned' => (bool) $m->is_pinned,
                'reads_count' => (int) ($m->reads_count ?? 0),
                'sender_name' => $m->sender?->name ?? 'Admin',
                'created_at_iso' => $m->created_at?->toIso8601String(),
                'created_ts' => $m->created_at ? ($m->created_at->getTimestamp() * 1000) : 0,
            ])
            ->values();

        return [
            'messages' => $messages->all(),
            'stats' => [
                'total_messages' => $messages->count(),
                'pinned_messages' => $messages->where('is_pinned', true)->count(),
                'total_recipients' => $totalRecipients,
            ],
        ];
    }

    public function index(): Response
    {
        return Inertia::render('Announcements/Index', self::buildAdminAnnouncementsPayload());
    }

    public function store(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'body' => ['required', 'string', 'max:5000'],
            'category' => ['required', 'string', 'in:info,update,important,maintenance'],
            'target_audience' => ['required', 'string', 'in:all,vvip,user'],
            'is_pinned' => ['boolean'],
        ]);

        BroadcastMessage::create([
            'sender_id' => $request->user()->id,
            'title' => trim($validated['title']),
            'body' => trim($validated['body']),
            'category' => $validated['category'],
            'target_audience' => $validated['target_audience'],
            'is_pinned' => (bool) ($validated['is_pinned'] ?? false),
        ]);
        RealtimeBridge::notify('nav_refresh', ['scope' => 'announcements']);

        return redirect()->route('announcements.index');
    }

    public function destroy(BroadcastMessage $broadcastMessage): RedirectResponse
    {
        $broadcastMessage->delete();
        RealtimeBridge::notify('nav_refresh', ['scope' => 'announcements']);

        return redirect()->route('announcements.index');
    }

    public function apiIndex(Request $request): JsonResponse
    {
        return response()->json(self::buildPayloadForUser($request->user()));
    }

    public function apiMarkRead(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $message = BroadcastMessage::query()
            ->visibleTo($user)
            ->where('id', $id)
            ->firstOrFail();

        BroadcastMessageRead::firstOrCreate(
            [
                'broadcast_message_id' => $message->id,
                'user_id' => $user->id,
            ],
            [
                'read_at' => now(),
            ]
        );

        $unreadCount = BroadcastMessage::query()
            ->visibleTo($user)
            ->whereDoesntHave('reads', static fn ($q) => $q->where('user_id', $user->id))
            ->count();

        return response()->json([
            'ok' => true,
            'unread_count' => $unreadCount,
        ]);
    }

    public function apiMarkAllRead(Request $request): JsonResponse
    {
        $user = $request->user();
        $unreadIds = BroadcastMessage::query()
            ->visibleTo($user)
            ->whereDoesntHave('reads', static fn ($q) => $q->where('user_id', $user->id))
            ->pluck('id');

        if ($unreadIds->isNotEmpty()) {
            $now = now();
            $rows = $unreadIds->map(static fn ($msgId) => [
                'broadcast_message_id' => $msgId,
                'user_id' => $user->id,
                'read_at' => $now,
            ])->all();

            DB::table('broadcast_message_reads')->insertOrIgnore($rows);
        }

        return response()->json([
            'ok' => true,
            'unread_count' => 0,
        ]);
    }
}
