export interface TimezoneOption {
    tz: string;
    abbr: string;
    offsetLabel: string;
    labelId: string;
    labelEn: string;
    labelZh: string;
}

export interface TimezoneMeta {
    tz: string;
    abbr: string;
    offset_label: string;
    full_label: string;
    offset_minutes_from_wib?: number;
}

export const DEFAULT_USER_TIMEZONE = 'Asia/Jakarta';
const TZ_STORAGE_KEY = 'v3rnet_user_tz';
const TZ_CHANGE_EVENT = 'v3rnet:tz-change';

export function getStoredClientTimezone(serverUserTz?: string | null): string {
    if (typeof window !== 'undefined') {
        try {
            const local = (window.localStorage.getItem(TZ_STORAGE_KEY) || '').trim();
            if (local) return local;
        } catch {
            // Ignore storage restriction
        }
    }
    const cleanServer = (serverUserTz || '').trim();
    return cleanServer || DEFAULT_USER_TIMEZONE;
}

export function setStoredClientTimezone(tz: string): void {
    const clean = (tz || '').trim() || DEFAULT_USER_TIMEZONE;
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.setItem(TZ_STORAGE_KEY, clean);
    } catch {
        // Ignore storage restriction
    }
    window.dispatchEvent(new CustomEvent<string>(TZ_CHANGE_EVENT, { detail: clean }));
}

export function onClientTimezoneChange(callback: (tz: string) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (ev: Event) => {
        const next = ((ev as CustomEvent<string>).detail || '').trim();
        if (next) callback(next);
    };
    window.addEventListener(TZ_CHANGE_EVENT, handler);
    return () => window.removeEventListener(TZ_CHANGE_EVENT, handler);
}

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
    {
        tz: 'Asia/Jakarta',
        abbr: 'WIB',
        offsetLabel: 'UTC+7',
        labelId: 'WIB (UTC+7) — Indonesia Barat / Jakarta',
        labelEn: 'WIB (UTC+7) — Western Indonesia / Jakarta',
        labelZh: 'WIB (UTC+7) — 印尼西部时间 / 雅加达',
    },
    {
        tz: 'Asia/Makassar',
        abbr: 'WITA',
        offsetLabel: 'UTC+8',
        labelId: 'WITA (UTC+8) — Indonesia Tengah / Bali',
        labelEn: 'WITA (UTC+8) — Central Indonesia / Bali',
        labelZh: 'WITA (UTC+8) — 印尼中部时间 / 巴厘岛',
    },
    {
        tz: 'Asia/Jayapura',
        abbr: 'WIT',
        offsetLabel: 'UTC+9',
        labelId: 'WIT (UTC+9) — Indonesia Timur / Jayapura',
        labelEn: 'WIT (UTC+9) — Eastern Indonesia / Jayapura',
        labelZh: 'WIT (UTC+9) — 印尼东部时间 / 查亚普拉',
    },
    {
        tz: 'Asia/Shanghai',
        abbr: 'CST',
        offsetLabel: 'UTC+8',
        labelId: 'China CST (UTC+8) — Beijing / Shanghai',
        labelEn: 'China CST (UTC+8) — Beijing / Shanghai',
        labelZh: '中国标准时间 CST (UTC+8) — 北京 / 上海',
    },
    {
        tz: 'Asia/Hong_Kong',
        abbr: 'HKT',
        offsetLabel: 'UTC+8',
        labelId: 'HKT / SGT (UTC+8) — Hong Kong / Taiwan / Singapore',
        labelEn: 'HKT / SGT (UTC+8) — Hong Kong / Taiwan / Singapore',
        labelZh: '港澳台新时间 HKT/SGT (UTC+8) — 香港 / 台北 / 新加坡',
    },
    {
        tz: 'Asia/Tehran',
        abbr: 'IRST',
        offsetLabel: 'UTC+3:30',
        labelId: 'Iran IRST (UTC+3:30) — Tehran',
        labelEn: 'Iran IRST (UTC+3:30) — Tehran',
        labelZh: '伊朗时间 IRST (UTC+3:30) — 德黑兰',
    },
    {
        tz: 'Asia/Riyadh',
        abbr: 'AST',
        offsetLabel: 'UTC+3',
        labelId: 'Arab Saudi AST (UTC+3) — Riyadh',
        labelEn: 'Saudi Arabia AST (UTC+3) — Riyadh',
        labelZh: '沙特阿拉伯时间 AST (UTC+3) — 利雅得',
    },
    {
        tz: 'Asia/Dubai',
        abbr: 'GST',
        offsetLabel: 'UTC+4',
        labelId: 'UAE GST (UTC+4) — Dubai',
        labelEn: 'UAE GST (UTC+4) — Dubai',
        labelZh: '阿联酋时间 GST (UTC+4) — 迪拜',
    },
    {
        tz: 'Asia/Kolkata',
        abbr: 'IST',
        offsetLabel: 'UTC+5:30',
        labelId: 'India IST (UTC+5:30) — New Delhi',
        labelEn: 'India IST (UTC+5:30) — New Delhi',
        labelZh: '印度标准时间 IST (UTC+5:30) — 新德里',
    },
    {
        tz: 'Asia/Bangkok',
        abbr: 'ICT',
        offsetLabel: 'UTC+7',
        labelId: 'Indochina ICT (UTC+7) — Bangkok / Hanoi',
        labelEn: 'Indochina ICT (UTC+7) — Bangkok / Hanoi',
        labelZh: '中南半岛时间 ICT (UTC+7) — 曼谷 / 河内',
    },
    {
        tz: 'Asia/Tokyo',
        abbr: 'JST',
        offsetLabel: 'UTC+9',
        labelId: 'Jepang / Korea JST (UTC+9) — Tokyo / Seoul',
        labelEn: 'Japan / Korea JST (UTC+9) — Tokyo / Seoul',
        labelZh: '日韩标准时间 JST (UTC+9) — 东京 / 首尔',
    },
    {
        tz: 'Europe/Moscow',
        abbr: 'MSK',
        offsetLabel: 'UTC+3',
        labelId: 'Rusia MSK (UTC+3) — Moscow',
        labelEn: 'Russia MSK (UTC+3) — Moscow',
        labelZh: '俄罗斯时间 MSK (UTC+3) — 莫斯科',
    },
    {
        tz: 'Europe/Istanbul',
        abbr: 'TRT',
        offsetLabel: 'UTC+3',
        labelId: 'Turki TRT (UTC+3) — Istanbul',
        labelEn: 'Turkey TRT (UTC+3) — Istanbul',
        labelZh: '土耳其时间 TRT (UTC+3) — 伊斯坦布尔',
    },
    {
        tz: 'Europe/Berlin',
        abbr: 'CET',
        offsetLabel: 'UTC+1',
        labelId: 'Eropa Tengah CET (UTC+1/+2) — Berlin / Paris',
        labelEn: 'Central Europe CET (UTC+1/+2) — Berlin / Paris',
        labelZh: '中欧时间 CET (UTC+1/+2) — 柏林 / 巴黎',
    },
    {
        tz: 'Europe/London',
        abbr: 'GMT',
        offsetLabel: 'UTC+0',
        labelId: 'Inggris GMT/BST (UTC+0/+1) — London',
        labelEn: 'United Kingdom GMT/BST (UTC+0/+1) — London',
        labelZh: '英国时间 GMT/BST (UTC+0/+1) — 伦敦',
    },
    {
        tz: 'America/New_York',
        abbr: 'EST',
        offsetLabel: 'UTC-5',
        labelId: 'Amerika Timur EST/EDT (UTC-5/-4) — New York',
        labelEn: 'America East EST/EDT (UTC-5/-4) — New York',
        labelZh: '美国东部时间 EST/EDT (UTC-5/-4) — 纽约',
    },
    {
        tz: 'America/Chicago',
        abbr: 'CST-US',
        offsetLabel: 'UTC-6',
        labelId: 'Amerika Tengah CST/CDT (UTC-6/-5) — Chicago',
        labelEn: 'America Central CST/CDT (UTC-6/-5) — Chicago',
        labelZh: '美国中部时间 CST/CDT (UTC-6/-5) — 芝加哥',
    },
    {
        tz: 'America/Los_Angeles',
        abbr: 'PST',
        offsetLabel: 'UTC-8',
        labelId: 'Amerika Barat PST/PDT (UTC-8/-7) — Los Angeles',
        labelEn: 'America West PST/PDT (UTC-8/-7) — Los Angeles',
        labelZh: '美国西部时间 PST/PDT (UTC-8/-7) — 洛杉矶',
    },
    {
        tz: 'America/Sao_Paulo',
        abbr: 'BRT',
        offsetLabel: 'UTC-3',
        labelId: 'Brasil BRT (UTC-3) — São Paulo',
        labelEn: 'Brazil BRT (UTC-3) — São Paulo',
        labelZh: '巴西时间 BRT (UTC-3) — 圣保罗',
    },
    {
        tz: 'Africa/Cairo',
        abbr: 'EET',
        offsetLabel: 'UTC+2',
        labelId: 'Mesir EET (UTC+2) — Cairo',
        labelEn: 'Egypt EET (UTC+2) — Cairo',
        labelZh: '埃及时间 EET (UTC+2) — 开罗',
    },
    {
        tz: 'Africa/Abidjan',
        abbr: 'GMT',
        offsetLabel: 'UTC+0',
        labelId: 'Ivory Coast / West Africa GMT (UTC+0) — Abidjan',
        labelEn: 'Ivory Coast / West Africa GMT (UTC+0) — Abidjan',
        labelZh: '科特迪瓦 / 西非时间 GMT (UTC+0) — 阿比让',
    },
    {
        tz: 'UTC',
        abbr: 'UTC',
        offsetLabel: 'UTC+0',
        labelId: 'UTC (UTC+0) — Waktu Universal',
        labelEn: 'UTC (UTC+0) — Universal Coordinated Time',
        labelZh: '世界协调时间 UTC (UTC+0)',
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
