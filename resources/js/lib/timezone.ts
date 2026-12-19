export interface TimezoneOption {
    tz: string;
    abbr: string;
    offsetLabel: string;
    labelId: string;
    labelEn: string;
}

export interface TimezoneMeta {
    tz: string;
    abbr: string;
    offset_label: string;
    full_label: string;
    offset_minutes_from_wib?: number;
}

export const DEFAULT_USER_TIMEZONE = 'Asia/Jakarta';

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
    {
        tz: 'Asia/Jakarta',
        abbr: 'WIB',
        offsetLabel: 'UTC+7',
        labelId: '🇮🇩 WIB (UTC+7) — Indonesia Barat / Jakarta',
        labelEn: '🇮🇩 WIB (UTC+7) — Western Indonesia / Jakarta',
    },
    {
        tz: 'Asia/Makassar',
        abbr: 'WITA',
        offsetLabel: 'UTC+8',
        labelId: '🇮🇩 WITA (UTC+8) — Indonesia Tengah / Bali',
        labelEn: '🇮🇩 WITA (UTC+8) — Central Indonesia / Bali',
    },
    {
        tz: 'Asia/Jayapura',
        abbr: 'WIT',
        offsetLabel: 'UTC+9',
        labelId: '🇮🇩 WIT (UTC+9) — Indonesia Timur / Jayapura',
        labelEn: '🇮🇩 WIT (UTC+9) — Eastern Indonesia / Jayapura',
    },
    {
        tz: 'Asia/Shanghai',
        abbr: 'CST',
        offsetLabel: 'UTC+8',
        labelId: '🇨🇳 China CST (UTC+8) — Beijing / Shanghai',
        labelEn: '🇨🇳 China CST (UTC+8) — Beijing / Shanghai',
    },
    {
        tz: 'Asia/Hong_Kong',
        abbr: 'HKT',
        offsetLabel: 'UTC+8',
        labelId: '🇭🇰 HKT / SGT (UTC+8) — Hong Kong / Taiwan / Singapore',
        labelEn: '🇭🇰 HKT / SGT (UTC+8) — Hong Kong / Taiwan / Singapore',
    },
    {
        tz: 'Asia/Tehran',
        abbr: 'IRST',
        offsetLabel: 'UTC+3:30',
        labelId: '🇮🇷 Iran IRST (UTC+3:30) — Tehran',
        labelEn: '🇮🇷 Iran IRST (UTC+3:30) — Tehran',
    },
    {
        tz: 'Asia/Riyadh',
        abbr: 'AST',
        offsetLabel: 'UTC+3',
        labelId: '🇸🇦 Arab Saudi AST (UTC+3) — Riyadh',
        labelEn: '🇸🇦 Saudi Arabia AST (UTC+3) — Riyadh',
    },
    {
        tz: 'Asia/Dubai',
        abbr: 'GST',
        offsetLabel: 'UTC+4',
        labelId: '🇦🇪 UAE GST (UTC+4) — Dubai',
        labelEn: '🇦🇪 UAE GST (UTC+4) — Dubai',
    },
    {
        tz: 'Asia/Kolkata',
        abbr: 'IST',
        offsetLabel: 'UTC+5:30',
        labelId: '🇮🇳 India IST (UTC+5:30) — New Delhi',
        labelEn: '🇮🇳 India IST (UTC+5:30) — New Delhi',
    },
    {
        tz: 'Asia/Bangkok',
        abbr: 'ICT',
        offsetLabel: 'UTC+7',
        labelId: '🇹🇭 Indochina ICT (UTC+7) — Bangkok / Hanoi',
        labelEn: '🇹🇭 Indochina ICT (UTC+7) — Bangkok / Hanoi',
    },
    {
        tz: 'Asia/Tokyo',
        abbr: 'JST',
        offsetLabel: 'UTC+9',
        labelId: '🇯🇵 Jepang / Korea JST (UTC+9) — Tokyo / Seoul',
        labelEn: '🇯🇵 Japan / Korea JST (UTC+9) — Tokyo / Seoul',
    },
    {
        tz: 'Europe/Moscow',
        abbr: 'MSK',
        offsetLabel: 'UTC+3',
        labelId: '🇷🇺 Rusia MSK (UTC+3) — Moscow',
        labelEn: '🇷🇺 Russia MSK (UTC+3) — Moscow',
    },
    {
        tz: 'Europe/Istanbul',
        abbr: 'TRT',
        offsetLabel: 'UTC+3',
        labelId: '🇹🇷 Turki TRT (UTC+3) — Istanbul',
        labelEn: '🇹🇷 Turkey TRT (UTC+3) — Istanbul',
    },
    {
        tz: 'Europe/Berlin',
        abbr: 'CET',
        offsetLabel: 'UTC+1',
        labelId: '🇪🇺 Eropa Tengah CET (UTC+1/+2) — Berlin / Paris',
        labelEn: '🇪🇺 Central Europe CET (UTC+1/+2) — Berlin / Paris',
    },
    {
        tz: 'Europe/London',
        abbr: 'GMT',
        offsetLabel: 'UTC+0',
        labelId: '🇬🇧 Inggris GMT/BST (UTC+0/+1) — London',
        labelEn: '🇬🇧 United Kingdom GMT/BST (UTC+0/+1) — London',
    },
    {
        tz: 'America/New_York',
        abbr: 'EST',
        offsetLabel: 'UTC-5',
        labelId: '🇺🇸 Amerika Timur EST/EDT (UTC-5/-4) — New York',
        labelEn: '🇺🇸 America East EST/EDT (UTC-5/-4) — New York',
    },
    {
        tz: 'America/Chicago',
        abbr: 'CST-US',
        offsetLabel: 'UTC-6',
        labelId: '🇺🇸 Amerika Tengah CST/CDT (UTC-6/-5) — Chicago',
        labelEn: '🇺🇸 America Central CST/CDT (UTC-6/-5) — Chicago',
    },
    {
        tz: 'America/Los_Angeles',
        abbr: 'PST',
        offsetLabel: 'UTC-8',
        labelId: '🇺🇸 Amerika Barat PST/PDT (UTC-8/-7) — Los Angeles',
        labelEn: '🇺🇸 America West PST/PDT (UTC-8/-7) — Los Angeles',
    },
    {
        tz: 'America/Sao_Paulo',
        abbr: 'BRT',
        offsetLabel: 'UTC-3',
        labelId: '🇧🇷 Brasil BRT (UTC-3) — São Paulo',
        labelEn: '🇧🇷 Brazil BRT (UTC-3) — São Paulo',
    },
    {
        tz: 'Africa/Cairo',
        abbr: 'EET',
        offsetLabel: 'UTC+2',
        labelId: '🇪🇬 Mesir EET (UTC+2) — Cairo',
        labelEn: '🇪🇬 Egypt EET (UTC+2) — Cairo',
    },
    {
        tz: 'Africa/Abidjan',
        abbr: 'GMT',
        offsetLabel: 'UTC+0',
        labelId: '🇨🇮 Ivory Coast / West Africa GMT (UTC+0) — Abidjan',
        labelEn: '🇨🇮 Ivory Coast / West Africa GMT (UTC+0) — Abidjan',
    },
    {
        tz: 'UTC',
        abbr: 'UTC',
        offsetLabel: 'UTC+0',
        labelId: '🌐 UTC (UTC+0) — Waktu Universal',
        labelEn: '🌐 UTC (UTC+0) — Universal Coordinated Time',
    },
];

export function resolveTimezoneMeta(tz?: string | null, serverMeta?: TimezoneMeta | null): TimezoneMeta {
    if (serverMeta && serverMeta.tz && (!tz || serverMeta.tz === tz)) {
        return serverMeta;
    }
    const clean = (tz || '').trim() || DEFAULT_USER_TIMEZONE;
    const found = TIMEZONE_OPTIONS.find((o) => o.tz === clean);
    if (found) {
        return {
            tz: found.tz,
            abbr: found.abbr,
            offset_label: found.offsetLabel,
            full_label: `${found.abbr} (${found.offsetLabel})`,
        };
    }
    return {
        tz: clean,
        abbr: clean.split('/').pop()?.replace(/_/g, ' ') || 'LOCAL',
        offset_label: 'LOCAL',
        full_label: clean,
    };
}

export function formatLiveClockInTz(tz?: string | null, includeDate = false): string {
    const target = (tz || '').trim() || DEFAULT_USER_TIMEZONE;
    try {
        const now = new Date();
        if (includeDate) {
            return new Intl.DateTimeFormat('en-GB', {
                timeZone: target,
                year: 'numeric',
                month: 'short',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
            }).format(now);
        }
        return new Intl.DateTimeFormat('en-GB', {
            timeZone: target,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        }).format(now);
    } catch {
        return new Date().toTimeString().slice(0, 8);
    }
}
