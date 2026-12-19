export interface User {
    id: number;
    name: string;
    username?: string | null;
    email: string;
    email_verified_at?: string;
    phone_number?: string;
    avatar_url?: string | null;
    expired_at?: string;
    is_admin: boolean;
    role?: 'admin' | 'vvip' | 'user' | string;
    timezone?: string;
    timezone_meta?: {
        tz: string;
        abbr: string;
        offset_label: string;
        full_label: string;
        offset_minutes_from_wib?: number;
    };
}

export interface NotificationItem {
    id: number;
    title: string;
    body: string;
    category: 'info' | 'update' | 'important' | 'maintenance' | string;
    target_audience: 'all' | 'vvip' | 'user' | string;
    is_pinned: boolean;
    is_read: boolean;
    sender_name: string;
    created_at_iso?: string | null;
    created_ts: number;
}

export interface NotificationPayload {
    unread_count: number;
    items: NotificationItem[];
}

export type PageProps<
    T extends Record<string, unknown> = Record<string, unknown>,
> = T & {
    auth: {
        user: User;
    };
    notifications?: NotificationPayload;
    detected_lang?: 'id' | 'en' | 'zh';
};
