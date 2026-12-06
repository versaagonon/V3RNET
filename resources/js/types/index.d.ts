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
}

export type PageProps<
    T extends Record<string, unknown> = Record<string, unknown>,
> = T & {
    auth: {
        user: User;
    };
};
