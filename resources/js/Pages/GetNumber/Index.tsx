import { useState, useEffect, useMemo, useRef, useCallback, FormEventHandler, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, usePage } from '@inertiajs/react';
import axios from 'axios';
import { useLang } from '@/lib/i18n';
import { useRealtimeStream } from '@/lib/useRealtimeStream';
import { classifyGachaErrorReason, recordClientGachaProbe } from '@/lib/gachaArchiveSync';
import FloatingToastStack, { FloatingToastItem } from '@/Components/FloatingToast';
import {
    AlertCircle,
    BellOff,
    BellRing,
    Check,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    ClipboardCheck,
    Clock,
    Copy,
    Download,
    Inbox,
    Loader2,
    Phone,
    RefreshCw,
    Search,
    Sparkles,
    Trash2,
    Volume2,
    VolumeX,
    XCircle,
    Zap,
} from 'lucide-react';

type NumberStatus = 'SUCCESS' | 'PENDING' | 'FAILED';
type StatusFilter = 'ALL' | NumberStatus;

interface ProvisionedNumber {
    id: string;
    db_id?: number;
    copy: string;
    country: string;
    full_number: string;
    iso?: string;
    number: string;
    operator: string;
    status: 'pending' | 'success' | 'failed';
    error_reason?: string;
    range_used: string;
    requested_at: string;
    requested_at_iso?: string;
    requested_ts: number;
    otp_records?: OtpItem[];
}

interface OtpItem {
    id?: number;
    nid: string;
    number: string;
    otp: string;
    extracted_code: string | null;
    country: string;
    operator: string;
    created_at: string;
    created_at_iso?: string;
    created_ts?: number;
    is_read?: boolean;
}

interface ArchiveMeta {
    selected_date: string;
    today_date: string;
    is_today: boolean;
    prev_date: string;
    next_date: string | null;
    display_label: string;
    timezone: string;
}

interface UnifiedNumberRow {
    id: string;
    digits: string;
    display_number: string;
    copy_value: string;
    country: string;
    operator: string;
    range_used?: string;
    status: NumberStatus;
    error_reason?: string;
    timestamp: string;
    raw_ts: number;
    otp_records: OtpItem[];
    is_local_queue: boolean;
}

const MAX_BULK_ITEMS_USER = 5;
const MAX_BULK_ITEMS_ADMIN = 10;
const BULK_DELAY_MS = 250;
const BULK_CONCURRENCY = 2;

const LEGACY_STORAGE_KEYS = [
    'v3rnet_number_queue_v1',
    'v3rnet_otp_history_v1',
    'v3rnet_cleared_otp_keys_v1',
    'v3rnet_seen_otp_keys_v1',
];

function normalizeDigits(val: string): string {
    return (val || '').replace(/\D/g, '');
}

function otpRecordKey(o: OtpItem): string {
    const nid = (o.nid || '').trim();
    if (nid) return `nid:${nid}`;
    return `num:${normalizeDigits(o.number)}|code:${o.extracted_code || o.otp}`;
}

function otpContentKey(o: OtpItem): string {
    const digits = normalizeDigits(o.number);
    const code = (o.extracted_code || o.otp || '').trim();
    return `${digits}|${code}`;
}

function getUserTimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta';
    } catch {
        return 'Asia/Jakarta';
    }
}

function parseOtpTimeMs(val?: string): number {
    if (!val) return 0;
    let normalized = val.trim();
    if (!normalized.includes('T')) {
        normalized = normalized.replace(' ', 'T');
    }
    if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)) {
        normalized += 'Z';
    }
    const ts = Date.parse(normalized);
    return Number.isNaN(ts) ? 0 : ts;
}

function formatLocalTimestamp(val: string | undefined, tz: string, fallback = ''): string {
    const ts = parseOtpTimeMs(val);
    if (!ts) return fallback || val || '';
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        }).formatToParts(new Date(ts));
        const map: Record<string, string> = {};
        parts.forEach((p) => {
            map[p.type] = p.value;
        });
        const hr = map.hour === '24' ? '00' : map.hour;
        return `${map.year}-${map.month}-${map.day} ${hr}:${map.minute}:${map.second}`;
    } catch {
        return fallback || val || '';
    }
}

function formatRelativeTime(
    val: string | number | undefined,
    nowMs: number,
    t: (id: string, en: string) => string
): string {
    const ts = typeof val === 'number' ? val : parseOtpTimeMs(val);
    if (!ts) return '';
    const diffSec = Math.floor((nowMs - ts) / 1000);
    if (diffSec < 30) return t('baru saja', 'now');
    if (diffSec < 60) return t(`${diffSec}d lalu`, `${diffSec}s ago`);
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return t(`${mins}m lalu`, `${mins}m ago`);
    const hours = Math.floor(mins / 60);
    if (hours < 24) {
        return t(`${hours} jam lalu`, hours === 1 ? '1 hour ago' : `${hours} hours ago`);
    }
    const days = Math.floor(hours / 24);
    return t(`${days} hari lalu`, days === 1 ? '1 day ago' : `${days} days ago`);
}

function mergeOtpLists(incoming: OtpItem[], existing: OtpItem[]): OtpItem[] {
    const byKey = new Map<string, OtpItem>();
    const seenContent = new Set<string>();
    [...incoming, ...existing].forEach((item) => {
        if (!item || !normalizeDigits(item.number)) return;
        const k = otpRecordKey(item);
        const ck = otpContentKey(item);
        if (!byKey.has(k) && !seenContent.has(ck)) {
            byKey.set(k, item);
            seenContent.add(ck);
        }
    });
    return Array.from(byKey.values())
        .sort((a, b) => {
            const diff = parseOtpTimeMs(b.created_at) - parseOtpTimeMs(a.created_at);
            if (diff !== 0) return diff;
            return (b.created_at || '').localeCompare(a.created_at || '');
        })
        .slice(0, 300);
}

export default function GetNumberIndex() {
    const pageProps = usePage().props as any;
    const { prefillRange, initialOtps } = pageProps;
    const isAdmin = Boolean(pageProps?.auth?.user?.is_admin);
    const maxBulkItems = isAdmin ? MAX_BULK_ITEMS_ADMIN : MAX_BULK_ITEMS_USER;
    const { t } = useLang();

    const [inputMode, setInputMode] = useState<'single' | 'bulk'>('single');
    const [rangeInput, setRangeInput] = useState<string>(prefillRange || '');
    const actorUsername = String(
        pageProps?.auth?.user?.username || pageProps?.auth?.user?.name || ''
    ).trim() || null;

    useEffect(() => {
        if (prefillRange) {
            setInputMode('single');
            setRangeInput(prefillRange);
        }
    }, [prefillRange]);
    const [bulkInput, setBulkInput] = useState<string>('');
    const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
    const [provisioning, setProvisioning] = useState<boolean>(false);
    const [provError, setProvError] = useState<string>('');

    const [queue, setQueue] = useState<ProvisionedNumber[]>(() =>
        Array.isArray(initialOtps?.queue) ? initialOtps.queue : []
    );

    const [seenLocalKeys, setSeenLocalKeys] = useState<string[]>([]);
    const [expandedOtpKeys, setExpandedOtpKeys] = useState<Record<string, boolean>>({});
    const seenLocalSet = useMemo(() => new Set(seenLocalKeys), [seenLocalKeys]);

    const markOtpAsSeen = (o: OtpItem) => {
        const rk = otpRecordKey(o);
        const ck = otpContentKey(o);
        setSeenLocalKeys((prev) => (prev.includes(rk) ? prev : [...prev, rk, ck]));
        setOtps((prev) =>
            prev.map((item) =>
                (o.id && item.id === o.id) || otpRecordKey(item) === rk ? { ...item, is_read: true } : item
            )
        );
        setQueue((prev) =>
            prev.map((q) => ({
                ...q,
                otp_records: (q.otp_records || []).map((item) =>
                    (o.id && item.id === o.id) || otpRecordKey(item) === rk ? { ...item, is_read: true } : item
                ),
            }))
        );
        if (o.id && !o.is_read) {
            axios.post(route('v3rnet.api.otps.read', o.id)).catch(() => { });
        }
    };

    const [otps, setOtps] = useState<OtpItem[]>(() =>
        Array.isArray(initialOtps?.otps) ? initialOtps.otps : []
    );
    const [otpFetchedAt, setOtpFetchedAt] = useState<string>(initialOtps?.fetched_at || '');
    const [otpPolling, setOtpPolling] = useState<boolean>(false);
    const [otpCooldown, setOtpCooldown] = useState<number>(4);
    const [otpSearch, setOtpSearch] = useState<string>('');
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
    const [copiedKey, setCopiedKey] = useState<string>('');
    const [deleteTarget, setDeleteTarget] = useState<UnifiedNumberRow | null>(null);
    const [deletingSingle, setDeletingSingle] = useState<boolean>(false);
    const [archiveSuccessOnly, setArchiveSuccessOnly] = useState<boolean>(true);
    const [nowMs, setNowMs] = useState<number>(() => Date.now());
    const [toasts, setToasts] = useState<FloatingToastItem[]>([]);
    const userTz = useMemo(() => getUserTimeZone(), []);

    const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
        if (typeof window === 'undefined') return true;
        try {
            return localStorage.getItem('v3rnet_sound_otp') !== '0';
        } catch {
            return true;
        }
    });
    const [autoCopyEnabled, setAutoCopyEnabled] = useState<boolean>(() => {
        if (typeof window === 'undefined') return false;
        try {
            return localStorage.getItem('v3rnet_autocopy_otp') === '1';
        } catch {
            return false;
        }
    });
    const [pushEnabled, setPushEnabled] = useState<boolean>(() => {
        if (typeof window === 'undefined' || !('Notification' in window)) return false;
        try {
            return Notification.permission === 'granted' && localStorage.getItem('v3rnet_push_otp') !== '0';
        } catch {
            return false;
        }
    });

    const soundRef = useRef<boolean>(soundEnabled);
    soundRef.current = soundEnabled;
    const autoCopyRef = useRef<boolean>(autoCopyEnabled);
    autoCopyRef.current = autoCopyEnabled;
    const pushRef = useRef<boolean>(pushEnabled);
    pushRef.current = pushEnabled;
    const audioCtxRef = useRef<AudioContext | null>(null);
    const knownOtpKeysRef = useRef<Set<string>>(
        new Set(
            (Array.isArray(initialOtps?.otps) ? (initialOtps.otps as OtpItem[]) : []).map((o) =>
                otpRecordKey(o)
            )
        )
    );
    const hasSeededKnownOtpsRef = useRef<boolean>(false);

    const playSoftOtpChime = useCallback(() => {
        if (typeof window === 'undefined') return;
        try {
            const Ctx =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return;
            if (!audioCtxRef.current) {
                audioCtxRef.current = new Ctx();
            }
            const ctx = audioCtxRef.current;
            if (ctx.state === 'suspended') {
                ctx.resume().catch(() => { });
            }
            const now = ctx.currentTime;
            const playTone = (freq: number, startOffset: number, dur: number) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(freq, now + startOffset);
                gain.gain.setValueAtTime(0.0001, now + startOffset);
                gain.gain.exponentialRampToValueAtTime(0.11, now + startOffset + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + startOffset);
                osc.stop(now + startOffset + dur + 0.02);
            };
            playTone(1046.5, 0, 0.16);
            playTone(1318.5, 0.1, 0.24);
        } catch {
            // Ignore audio restrictions
        }
    }, []);

    const showWebPushOtp = useCallback((otpItem: OtpItem) => {
        if (typeof window === 'undefined' || !('Notification' in window)) return;
        if (Notification.permission !== 'granted') return;
        const code = (otpItem.extracted_code || otpItem.otp || '').trim();
        const title = `V3RNET OTP • +${normalizeDigits(otpItem.number)}`;
        const body = `${otpItem.country || ''} (${otpItem.operator || ''}) — ${code}`.trim();
        const opts: NotificationOptions = {
            body,
            icon: '/icons/pwa-192x192.png',
            badge: '/icons/pwa-192x192.png',
            tag: `v3rnet-otp-${otpRecordKey(otpItem)}`,
            data: { url: '/get-number' },
        };
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.ready
                .then((reg) => reg.showNotification(title, opts))
                .catch(() => {
                    try {
                        new Notification(title, opts);
                    } catch {
                        // ignore
                    }
                });
            return;
        }
        try {
            new Notification(title, opts);
        } catch {
            // ignore
        }
    }, []);
    const [archive, setArchive] = useState<ArchiveMeta>(() => ({
        selected_date: initialOtps?.archive?.selected_date || '',
        today_date: initialOtps?.archive?.today_date || '',
        is_today: initialOtps?.archive?.is_today ?? true,
        prev_date: initialOtps?.archive?.prev_date || '',
        next_date: initialOtps?.archive?.next_date ?? null,
        display_label: initialOtps?.archive?.display_label || t('Hari Ini', 'Today'),
        timezone: initialOtps?.archive?.timezone || getUserTimeZone(),
    }));
    const selectedDateRef = useRef<string>(initialOtps?.archive?.selected_date || '');
    const isTodayRef = useRef<boolean>(initialOtps?.archive?.is_today ?? true);

    const dismissToast = useCallback((id: string) => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
    }, []);

    const pushToast = useCallback((toast: Omit<FloatingToastItem, 'id'>) => {
        const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 5));
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            LEGACY_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
        } catch {
            // Ignore storage errors
        }
    }, []);

    const handleCopy = (val: string, key: string) => {
        navigator.clipboard?.writeText(val);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(''), 1500);
    };

    const otpInFlightRef = useRef<boolean>(false);

    const applyIncomingOtpsPayload = useCallback(
        (payload: any) => {
            if (!payload || typeof payload !== 'object') return;
            if (Array.isArray(payload.queue)) {
                setQueue(payload.queue);
            }
            if (Array.isArray(payload.otps)) {
                const incomingOtps = mergeOtpLists(payload.otps as OtpItem[], []);
                const isViewingToday = payload.archive ? Boolean(payload.archive.is_today) : isTodayRef.current;

                if (!hasSeededKnownOtpsRef.current) {
                    incomingOtps.forEach((o) => knownOtpKeysRef.current.add(otpRecordKey(o)));
                    hasSeededKnownOtpsRef.current = true;
                } else if (isViewingToday) {
                    const freshOtps = incomingOtps.filter((o) => !knownOtpKeysRef.current.has(otpRecordKey(o)));
                    incomingOtps.forEach((o) => knownOtpKeysRef.current.add(otpRecordKey(o)));

                    if (freshOtps.length > 0) {
                        const newest = freshOtps[0];
                        const codeToCopy = (newest.extracted_code || newest.otp || '').trim();

                        if (soundRef.current) {
                            playSoftOtpChime();
                        }

                        if (
                            autoCopyRef.current &&
                            codeToCopy &&
                            typeof document !== 'undefined' &&
                            document.visibilityState === 'visible'
                        ) {
                            navigator.clipboard?.writeText(codeToCopy).catch(() => { });
                            pushToast({
                                type: 'success',
                                title: t('OTP Disalin Otomatis', 'OTP Auto-Copied'),
                                subtitle: `+${normalizeDigits(newest.number)}`,
                                detail: codeToCopy,
                                durationMs: 3600,
                            });
                        }

                        if (pushRef.current) {
                            showWebPushOtp(newest);
                        }
                    }
                }

                setOtps(incomingOtps);
                setOtpFetchedAt(payload.fetched_at || '');
            }
            if (payload.archive) {
                setArchive(payload.archive);
                selectedDateRef.current = payload.archive.selected_date || '';
                isTodayRef.current = Boolean(payload.archive.is_today);
            }
        },
        [playSoftOtpChime, t]
    );

    const pollOtps = async (targetDate?: string) => {
        if (otpInFlightRef.current) return;
        otpInFlightRef.current = true;
        setOtpPolling(true);
        const dateParam =
            typeof targetDate === 'string'
                ? targetDate
                : isTodayRef.current
                    ? ''
                    : selectedDateRef.current;
        try {
            const resp = await axios.get(route('v3rnet.api.otps'), {
                params: {
                    ...(dateParam ? { date: dateParam } : {}),
                    tz: userTz,
                },
                timeout: 6000,
            });
            applyIncomingOtpsPayload(resp.data);
        } catch {
            // Silent retry next cycle
        } finally {
            otpInFlightRef.current = false;
            setOtpPolling(false);
            setOtpCooldown(4);
        }
    };

    const realtime = useRealtimeStream({
        channel: 'otps',
        enabled: archive.is_today,
        params: {
            date: archive.is_today ? '' : archive.selected_date,
            tz: userTz,
        },
        onMessage: (snap) => {
            applyIncomingOtpsPayload(snap);
        },
        extraEvents: {
            otps_tick: (tick) => {
                if (tick?.fetched_at) {
                    setOtpFetchedAt(String(tick.fetched_at));
                }
            },
        },
    });

    const switchArchiveDate = (nextDate: string | null) => {
        if (!nextDate) return;
        selectedDateRef.current = nextDate;
        setArchiveSuccessOnly(true);
        setStatusFilter('ALL');
        otpInFlightRef.current = false;
        pollOtps(nextDate);
    };

    useEffect(() => {
        const tick = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            setNowMs(Date.now());
        }, 15000);
        return () => clearInterval(tick);
    }, []);

    // Seed known OTP keys from initial server props; poll ONLY if realtime.js stream falls back
    useEffect(() => {
        if (!hasSeededKnownOtpsRef.current && Array.isArray(initialOtps?.otps)) {
            (initialOtps.otps as OtpItem[]).forEach((o) => knownOtpKeysRef.current.add(otpRecordKey(o)));
            hasSeededKnownOtpsRef.current = true;
        }
    }, []);

    useEffect(() => {
        if (realtime.status !== 'fallback') {
            return;
        }
        pollOtps();
        const tmr = setInterval(() => {
            const isHidden = typeof document !== 'undefined' && document.visibilityState !== 'visible';
            if (isHidden && !pushRef.current) {
                return;
            }
            if (!isTodayRef.current) {
                return;
            }
            setOtpCooldown((prev) => {
                if (prev <= 1) {
                    pollOtps();
                    return isHidden ? 6 : 4;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(tmr);
    }, [realtime.status]);

    const parseBulkRanges = (raw: string): string[] => {
        const seen = new Set<string>();
        const out: string[] = [];
        raw.split(/[\r\n,;]+/).forEach((part) => {
            const trimmed = part.trim();
            if (!trimmed || trimmed.startsWith('#')) return;
            const firstCol = trimmed.split('|')[0].trim();
            const cleaned = firstCol.replace(/\s+/g, '').replace(/[^0-9+Xx]/g, '');
            if (!cleaned) return;
            const key = cleaned.replace(/^\+/, '').toUpperCase();
            if (seen.has(key)) return;
            seen.add(key);
            out.push(cleaned);
        });
        return out;
    };

    const isRateLimitResponse = (status?: number, msg?: string): boolean => {
        if (status === 429) return true;
        const m = (msg || '').toLowerCase();
        return m.includes('too many') || m.includes('rate limit') || m.includes('throttle') || m.includes('429');
    };

    const provisionSingleRange = async (cleanRange: string): Promise<boolean> => {
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const resp = await axios.post(
                    route('v3rnet.api.getnum'),
                    {
                        range: cleanRange,
                        is_national: false,
                        remove_plus: false,
                    },
                    { timeout: 12000 }
                );
                const savedItem = resp.data?.queue_item as ProvisionedNumber | undefined;
                if (resp.data?.ok && resp.data?.data) {
                    if (savedItem) {
                        const reqDigits = cleanRange.replace(/\D+/g, '');
                        const gotDigits = String(savedItem.full_number || savedItem.number || '').replace(/\D+/g, '');
                        if (!/x/i.test(cleanRange) && reqDigits.length >= 8) {
                            if (gotDigits && gotDigits !== reqDigits) {
                                recordClientGachaProbe(cleanRange, 'out_of_stock', actorUsername);
                                recordClientGachaProbe(gotDigits, 'pending', actorUsername);
                            } else {
                                recordClientGachaProbe(cleanRange, 'pending', actorUsername);
                            }
                        } else if (gotDigits.length >= 8) {
                            recordClientGachaProbe(gotDigits, 'pending', actorUsername);
                        }
                        setQueue((prev) => [savedItem, ...prev.filter((x) => x.id !== savedItem.id)]);
                        pushToast({
                            type: 'success',
                            title: t('Berhasil Standby', 'Standby Active'),
                            subtitle: `+${savedItem.full_number || savedItem.number}`,
                            detail: `${savedItem.country} • ${savedItem.operator}`,
                            durationMs: 4500,
                        });
                    }
                    return true;
                }
                const msg = resp.data?.message || t('Stok habis atau range tidak valid.', 'Out of stock or Invalid Range.');
                const apiStatus = Number(resp.data?.status || 0);
                if (attempt < maxAttempts && isRateLimitResponse(apiStatus, msg)) {
                    await new Promise((r) => setTimeout(r, 2000 * attempt));
                    continue;
                }
                if (![429, 502, 503, 504].includes(apiStatus) && !isRateLimitResponse(apiStatus, msg)) {
                    recordClientGachaProbe(cleanRange, classifyGachaErrorReason(msg), actorUsername);
                }
                if (inputMode === 'single') setProvError(msg);
                pushToast({
                    type: 'error',
                    title: t('Rute Tidak Tersedia', 'Route Unavailable'),
                    subtitle: cleanRange,
                    detail: msg,
                    durationMs: 5000,
                });
                return false;
            } catch (err: any) {
                const httpStatus = Number(err?.response?.status || 0);
                const msg =
                    err?.response?.data?.message ||
                    err?.message ||
                    t('Out of stock or Invalid Range', 'Out of stock or Invalid Range');
                if (attempt < maxAttempts && isRateLimitResponse(httpStatus, msg)) {
                    await new Promise((r) => setTimeout(r, 2000 * attempt));
                    continue;
                }
                if (httpStatus > 0 && ![429, 502, 503, 504].includes(httpStatus) && !isRateLimitResponse(httpStatus, msg)) {
                    recordClientGachaProbe(cleanRange, classifyGachaErrorReason(msg), actorUsername);
                }
                if (inputMode === 'single') setProvError(msg);
                pushToast({
                    type: 'error',
                    title: t('Rute Tidak Tersedia', 'Route Unavailable'),
                    subtitle: cleanRange,
                    detail: msg,
                    durationMs: 5000,
                });
                return false;
            }
        }
        return false;
    };

    const handleProvision: FormEventHandler = async (e) => {
        e.preventDefault();
        if (provisioning) return;
        setProvError('');

        if (inputMode === 'single') {
            const cleanRange = rangeInput.trim().replace(/[\s\-()]+/g, '').toUpperCase();
            if (!cleanRange) return;
            if (!/^\+?[0-9][0-9X]{2,23}$/.test(cleanRange)) {
                setProvError(
                    t(
                        'Format nomor/prefix tidak valid. Gunakan angka (boleh spasi atau + di depan), contoh: +62 878 61022767 atau 263777XXX.',
                        'Invalid number/prefix format. Use digits (spaces or leading + allowed), e.g. +62 878 61022767 or 263777XXX.'
                    )
                );
                return;
            }
            setProvisioning(true);
            try {
                await provisionSingleRange(cleanRange);
            } finally {
                setProvisioning(false);
            }
            return;
        }

        const targets = parseBulkRanges(bulkInput);
        if (targets.length === 0) {
            setProvError(t('Masukkan minimal 1 prefix/nomor pada mode Bulk.', 'Enter at least 1 prefix/number in Bulk mode.'));
            return;
        }
        if (targets.length > maxBulkItems) {
            const limitMsg = t(
                `Maksimal ${maxBulkItems} nomor/prefix dalam sekali Bulk (terdeteksi ${targets.length}).`,
                `Maximum ${maxBulkItems} numbers/prefixes per Bulk (detected ${targets.length}).`
            );
            setProvError(limitMsg);
            pushToast({
                type: 'error',
                title: t('Batas Bulk', 'Bulk Limit Exceeded'),
                subtitle: `${targets.length} / ${maxBulkItems}`,
                detail: limitMsg,
                durationMs: 4500,
            });
            return;
        }

        setProvisioning(true);
        setBulkProgress({ done: 0, total: targets.length });
        let okCount = 0;
        let doneCount = 0;
        let nextIndex = 0;
        try {
            const workerCount = Math.min(BULK_CONCURRENCY, targets.length);
            const runWorker = async (workerIdx: number) => {
                if (workerIdx > 0) {
                    await new Promise((r) => setTimeout(r, workerIdx * 140));
                }
                while (true) {
                    const idx = nextIndex++;
                    if (idx >= targets.length) break;
                    const ok = await provisionSingleRange(targets[idx]);
                    if (ok) okCount++;
                    doneCount++;
                    setBulkProgress({ done: doneCount, total: targets.length });
                    if (nextIndex < targets.length) {
                        await new Promise((r) => setTimeout(r, BULK_DELAY_MS));
                    }
                }
            };
            await Promise.all(Array.from({ length: workerCount }, (_, w) => runWorker(w)));
            if (okCount === 0) {
                setProvError(t(`Semua ${targets.length} target gagal diambil.`, `All ${targets.length} targets failed.`));
            }
        } finally {
            setProvisioning(false);
            setBulkProgress(null);
        }
    };

    const removeQueueItem = async (id: string) => {
        setDeletingSingle(true);
        try {
            const numericId = Number(id);
            if (Number.isInteger(numericId) && numericId > 0) {
                await axios.delete(route('v3rnet.api.numbers.delete', numericId));
            }
            setQueue((prev) => prev.filter((item) => item.id !== id));
            setDeleteTarget(null);
        } catch {
            // Retain UI state if server delete failed
        } finally {
            setDeletingSingle(false);
        }
    };

    const unifiedRows = useMemo<UnifiedNumberRow[]>(() => {
        const seenNumberIds = new Set<string>();
        const seenOtpIds = new Set<string>();
        const rows: UnifiedNumberRow[] = [];

        queue.forEach((q) => {
            const digits = normalizeDigits(q.full_number || q.number);
            const embeddedOtps = Array.isArray(q.otp_records) ? q.otp_records : [];
            const matchedOtps = mergeOtpLists(embeddedOtps, []);
            matchedOtps.forEach((o) => {
                seenOtpIds.add(otpRecordKey(o));
            });
            seenNumberIds.add(q.id);

            const hasSuccess = matchedOtps.length > 0 || q.status === 'success';
            const isTimedOut = q.status === 'pending' && !hasSuccess && Date.now() - q.requested_ts > 20 * 60 * 1000;
            const resolvedStatus: NumberStatus = hasSuccess
                ? 'SUCCESS'
                : q.status === 'failed' || isTimedOut
                    ? 'FAILED'
                    : 'PENDING';

            const latestOtp = matchedOtps[0];
            const rawTs =
                (latestOtp?.created_ts && latestOtp.created_ts > 0 ? latestOtp.created_ts : 0) ||
                parseOtpTimeMs(latestOtp?.created_at_iso || latestOtp?.created_at) ||
                q.requested_ts ||
                parseOtpTimeMs(q.requested_at_iso || q.requested_at);

            rows.push({
                id: q.id,
                digits,
                display_number: q.status === 'failed' ? q.range_used : `+${(q.number || q.full_number).replace(/^\+/, '')}`,
                copy_value: q.copy || q.number,
                country: q.country,
                operator: q.operator,
                range_used: q.range_used,
                status: resolvedStatus,
                error_reason: hasSuccess
                    ? undefined
                    : q.error_reason || (isTimedOut ? t('Waktu tunggu OTP habis (>20 menit)', 'OTP Timeout (>20m)') : undefined),
                timestamp: formatLocalTimestamp(
                    matchedOtps[0]?.created_at_iso || matchedOtps[0]?.created_at || q.requested_at_iso || q.requested_at,
                    userTz,
                    matchedOtps[0]?.created_at || q.requested_at
                ),
                raw_ts: rawTs,
                otp_records: matchedOtps,
                is_local_queue: true,
            });
        });

        // Orphaned OTPs belonging ONLY to the current user (e.g. if parent UserNumber entry was removed)
        const orphanByDigits = new Map<string, OtpItem[]>();
        otps.forEach((o) => {
            if (seenOtpIds.has(otpRecordKey(o))) return;
            const oDigits = normalizeDigits(o.number);
            if (!oDigits) return;
            const existingList = orphanByDigits.get(oDigits) || [];
            existingList.push(o);
            orphanByDigits.set(oDigits, existingList);
        });

        orphanByDigits.forEach((list, digits) => {
            const dedupedList = mergeOtpLists(list, []);
            const first = dedupedList[0];
            if (!first) return;
            rows.push({
                id: `api-${digits}`,
                digits,
                display_number: `+${digits}`,
                copy_value: `+${digits}`,
                country: first.country,
                operator: first.operator,
                status: 'SUCCESS',
                timestamp: formatLocalTimestamp(first.created_at_iso || first.created_at, userTz, first.created_at),
                raw_ts:
                    (first.created_ts && first.created_ts > 0 ? first.created_ts : 0) ||
                    parseOtpTimeMs(first.created_at_iso || first.created_at),
                otp_records: dedupedList,
                is_local_queue: false,
            });
        });

        return rows;
    }, [queue, otps, t]);

    const effectiveArchiveSuccessOnly = !archive.is_today && (!isAdmin || archiveSuccessOnly);

    const visibleBaseRows = useMemo(() => {
        if (effectiveArchiveSuccessOnly) {
            return unifiedRows.filter((r) => r.status === 'SUCCESS');
        }
        return unifiedRows;
    }, [unifiedRows, effectiveArchiveSuccessOnly]);

    const statusCounts = useMemo(() => {
        const counts = { ALL: visibleBaseRows.length, SUCCESS: 0, PENDING: 0, FAILED: 0 };
        visibleBaseRows.forEach((r) => {
            counts[r.status]++;
        });
        return counts;
    }, [visibleBaseRows]);

    const filteredRows = useMemo(() => {
        const q = otpSearch.trim().toLowerCase();
        return visibleBaseRows.filter((row) => {
            if (!effectiveArchiveSuccessOnly && statusFilter !== 'ALL' && row.status !== statusFilter) {
                return false;
            }
            if (!q) return true;
            const inOtp = row.otp_records.some(
                (o) => o.otp.toLowerCase().includes(q) || o.nid.toLowerCase().includes(q)
            );
            return (
                inOtp ||
                row.display_number.toLowerCase().includes(q) ||
                row.country.toLowerCase().includes(q) ||
                row.operator.toLowerCase().includes(q) ||
                (row.range_used || '').toLowerCase().includes(q)
            );
        });
    }, [visibleBaseRows, effectiveArchiveSuccessOnly, statusFilter, otpSearch]);

    const filterButtons: { key: StatusFilter; label: string; activeClass: string; badgeClass: string }[] = [
        {
            key: 'ALL',
            label: t('SEMUA', 'ALL'),
            activeClass: 'bg-lime-500 text-neutral-950 border-lime-500',
            badgeClass: 'bg-neutral-950/20 text-neutral-950',
        },
        {
            key: 'SUCCESS',
            label: t('BERHASIL', 'SUCCESS'),
            activeClass: 'bg-emerald-500 text-neutral-950 border-emerald-500',
            badgeClass: 'bg-neutral-950/20 text-neutral-950',
        },
        {
            key: 'PENDING',
            label: t('MENUNGGU', 'PENDING'),
            activeClass: 'bg-amber-500 text-neutral-950 border-amber-500',
            badgeClass: 'bg-neutral-950/20 text-neutral-950',
        },
        {
            key: 'FAILED',
            label: t('GAGAL', 'FAILED'),
            activeClass: 'bg-red-500 text-white border-red-500',
            badgeClass: 'bg-black/25 text-white',
        },
    ];

    const bulkTargets = useMemo(() => parseBulkRanges(bulkInput), [bulkInput]);
    const isBulkOverLimit = bulkTargets.length > maxBulkItems;

    return (
        <>
            <Head title={t('Ambil Nomor', 'Get Number')} />
            <FloatingToastStack toasts={toasts} onDismiss={dismissToast} />

            <div className="mb-6 sm:mb-8">
                <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">
                    {t('MESIN NOMOR VIRTUAL & OTP REAL-TIME', 'REAL-TIME VIRTUAL NUMBER & OTP ENGINE')}
                </span>
                <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
                    {t('AMBIL', 'GET')} <span className="text-lime-500">{t('NOMOR', 'NUMBER')}</span>
                </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 w-full max-w-full min-w-0">
                {/* Left Column: Request Number Form */}
                <div className="lg:col-span-5 space-y-6 min-w-0">
                    <form
                        onSubmit={handleProvision}
                        className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 space-y-5"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <Zap size={18} className="text-lime-500" />
                                <h3 className="text-base font-black uppercase tracking-tight">
                                    {t('Buat Nomor Virtual', 'Request Virtual Number')}
                                </h3>
                            </div>

                            <div className="inline-flex rounded-md bg-neutral-100 dark:bg-neutral-950 p-1 border border-neutral-200 dark:border-neutral-800">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setInputMode('single');
                                        setProvError('');
                                    }}
                                    className={`px-3 py-1 rounded text-[10px] font-black uppercase tracking-wider transition-all ${inputMode === 'single'
                                            ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                            : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                                        }`}
                                >
                                    {t('Tunggal', 'Single')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setInputMode('bulk');
                                        setProvError('');
                                    }}
                                    className={`px-3 py-1 rounded text-[10px] font-black uppercase tracking-wider transition-all ${inputMode === 'bulk'
                                            ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                            : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                                        }`}
                                >
                                    {t('Bulk', 'Bulk')}
                                </button>
                            </div>
                        </div>

                        {inputMode === 'single' ? (
                            <div>
                                <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-2">
                                    {t('Prefix / Range Tujuan', 'Target Prefix / Range')}
                                </label>
                                <input
                                    type="text"
                                    value={rangeInput}
                                    onChange={(e) => setRangeInput(e.target.value)}
                                    placeholder={t('Contoh: 22507XXX atau +4473845XXX', 'Example: 22507XXX or +4473845XXX')}
                                    className="w-full px-4 py-3.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-sm font-bold focus:ring-2 focus:ring-lime-500 outline-none"
                                    required
                                />
                            </div>
                        ) : (
                            <div>
                                <div className="flex items-center justify-between mb-2">
                                    <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                        {t(
                                            `Daftar Prefix / Nomor (Maks ${maxBulkItems} • 1 per baris atau pisah koma)`,
                                            `Prefix / Number List (Max ${maxBulkItems} • 1 per line or comma)`
                                        )}
                                    </label>
                                    <span
                                        className={`text-[10px] font-black px-2 py-0.5 rounded ${isBulkOverLimit
                                                ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                                                : 'bg-lime-500/15 text-lime-500'
                                            }`}
                                    >
                                        {bulkTargets.length} / {maxBulkItems} {t('item', 'items')}
                                    </span>
                                </div>
                                <textarea
                                    rows={5}
                                    value={bulkInput}
                                    onChange={(e) => setBulkInput(e.target.value)}
                                    placeholder={t(
                                        'Contoh:\n+266666\n+374444\n+374555\natau +266666,+374444,+374555',
                                        'Example:\n+266666\n+374444\n+374555\nor +266666,+374444,+374555'
                                    )}
                                    className="w-full px-4 py-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-xs font-bold focus:ring-2 focus:ring-lime-500 outline-none resize-y"
                                    required
                                />
                            </div>
                        )}

                        {provError && (
                            <div className="flex items-center gap-2 p-3 rounded-md bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-400">
                                <AlertCircle size={15} className="flex-shrink-0" />
                                <span>{provError}</span>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={provisioning || (inputMode === 'bulk' && isBulkOverLimit)}
                            className={`w-full py-4 rounded-md font-black text-xs uppercase tracking-[0.2em] flex items-center justify-center gap-2 transition-all shadow-lg ${provisioning || (inputMode === 'bulk' && isBulkOverLimit)
                                    ? 'bg-neutral-300 dark:bg-neutral-800 text-neutral-500 cursor-not-allowed shadow-none'
                                    : 'bg-lime-500 hover:bg-lime-400 text-neutral-950 shadow-lime-500/20'
                                }`}
                        >
                            {provisioning ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
                            {provisioning
                                ? bulkProgress
                                    ? t(
                                        `MEMPROSES ${bulkProgress.done}/${bulkProgress.total}...`,
                                        `PROCESSING ${bulkProgress.done}/${bulkProgress.total}...`
                                    )
                                    : t('MENGAMBIL NOMOR...', 'REQUESTING NUMBER...')
                                : inputMode === 'bulk'
                                    ? t('AMBIL SEMUA NOMOR (BULK)', 'REQUEST ALL (BULK)')
                                    : t('AMBIL NOMOR SEKARANG', 'GET NUMBER NOW')}
                        </button>
                    </form>
                </div>

                {/* Right Column: Live Number & OTP Queue */}
                <div className="lg:col-span-7 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 flex flex-col min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                        <div className="flex items-center gap-2.5">
                            <Inbox size={18} className="text-cyan-400" />
                            <div>
                                <h3 className="text-base font-black uppercase tracking-tight">
                                    {t('Antrean Nomor & Kotak OTP', 'Live Number & OTP Queue')}
                                </h3>
                                <p className="text-[11px] text-neutral-500 font-semibold flex items-center gap-1.5">
                                    {archive.is_today ? (
                                        realtime.isLive ? (
                                            <>
                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                                <span className="text-emerald-500 dark:text-emerald-400 font-bold">
                                                    {t('Realtime Node', 'Realtime Node')}
                                                </span>
                                                {otpFetchedAt ? <span>• {otpFetchedAt}</span> : null}
                                            </>
                                        ) : otpFetchedAt ? (
                                            `${t('Pembaruan otomatis', 'Auto update')} (${otpCooldown}s) • ${otpFetchedAt}`
                                        ) : (
                                            t('Pembaruan otomatis aktif', 'Auto update active')
                                        )
                                    ) : (
                                        `${t('Mode Arsip', 'Archive View')} • ${archive.display_label}`
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className="relative w-full sm:w-64">
                            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500" />
                            <input
                                type="text"
                                value={otpSearch}
                                onChange={(e) => setOtpSearch(e.target.value)}
                                placeholder={t('Cari nomor atau kode OTP...', 'Filter number or OTP...')}
                                className="w-full pl-9 pr-3 py-2 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>
                    </div>

                    {/* Toolbar inside Live Number & OTP Queue: Fetch OTP + Sound/AutoCopy/Push on LEFT, Filter buttons aligned RIGHT */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 mb-5 pb-4 border-b border-neutral-200/70 dark:border-neutral-800">
                        <div className="grid grid-cols-2 w-full sm:w-auto sm:flex sm:flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => pollOtps()}
                                disabled={otpPolling}
                                className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-md bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[10px] sm:text-[11px] font-black uppercase tracking-wider hover:border-lime-500/50 transition-colors whitespace-nowrap"
                            >
                                <RefreshCw size={13} className={otpPolling ? 'animate-spin text-lime-500' : 'text-lime-500'} />
                                <span>{t('Cek OTP', 'Fetch OTPs')}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    const next = !soundEnabled;
                                    setSoundEnabled(next);
                                    try {
                                        localStorage.setItem('v3rnet_sound_otp', next ? '1' : '0');
                                    } catch {
                                        // ignore
                                    }
                                    if (next) playSoftOtpChime();
                                }}
                                title={t('Toggle suara notifikasi saat OTP masuk', 'Toggle sound chime on incoming OTP')}
                                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md border text-[10px] font-black uppercase tracking-wider transition-colors whitespace-nowrap ${
                                    soundEnabled
                                        ? 'bg-lime-500/15 border-lime-500/40 text-lime-500'
                                        : 'bg-neutral-100 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500'
                                }`}
                            >
                                {soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                                <span>{t('Suara', 'Sound')}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    const next = !autoCopyEnabled;
                                    setAutoCopyEnabled(next);
                                    try {
                                        localStorage.setItem('v3rnet_autocopy_otp', next ? '1' : '0');
                                    } catch {
                                        // ignore
                                    }
                                }}
                                title={t('Salin otomatis kode OTP terbaru saat tab aktif', 'Auto-copy latest OTP code while tab is active')}
                                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md border text-[10px] font-black uppercase tracking-wider transition-colors whitespace-nowrap ${
                                    autoCopyEnabled
                                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-400'
                                        : 'bg-neutral-100 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500'
                                }`}
                            >
                                <ClipboardCheck size={13} />
                                <span>{t('Auto-Copy', 'Auto-Copy')}</span>
                            </button>

                            <button
                                type="button"
                                onClick={async () => {
                                    if (typeof window === 'undefined' || !('Notification' in window)) {
                                        pushToast({
                                            type: 'error',
                                            title: t('Tidak Didukung', 'Not Supported'),
                                            subtitle: 'Web Push',
                                            detail: t('Browser ini belum mendukung notifikasi PWA.', 'Notifications are not supported in this browser.'),
                                            durationMs: 4000,
                                        });
                                        return;
                                    }
                                    if (Notification.permission === 'default') {
                                        const perm = await Notification.requestPermission();
                                        const granted = perm === 'granted';
                                        setPushEnabled(granted);
                                        try {
                                            localStorage.setItem('v3rnet_push_otp', granted ? '1' : '0');
                                        } catch {
                                            // ignore
                                        }
                                        return;
                                    }
                                    if (Notification.permission === 'denied') {
                                        pushToast({
                                            type: 'error',
                                            title: t('Izin Ditolak', 'Permission Blocked'),
                                            subtitle: 'Web Push',
                                            detail: t('Aktifkan izin notifikasi di pengaturan browser.', 'Enable notification permission in browser settings.'),
                                            durationMs: 4500,
                                        });
                                        return;
                                    }
                                    const next = !pushEnabled;
                                    setPushEnabled(next);
                                    try {
                                        localStorage.setItem('v3rnet_push_otp', next ? '1' : '0');
                                    } catch {
                                        // ignore
                                    }
                                }}
                                title={t('Notifikasi Web Push PWA saat aplikasi diminimize', 'PWA Web Push notification when minimized')}
                                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md border text-[10px] font-black uppercase tracking-wider transition-colors whitespace-nowrap ${
                                    pushEnabled
                                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                                        : 'bg-neutral-100 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500'
                                }`}
                            >
                                {pushEnabled ? <BellRing size={13} /> : <BellOff size={13} />}
                                <span>{t('Notifikasi', 'Notification')}</span>
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-start sm:justify-end gap-1.5 sm:gap-2 w-full sm:w-auto sm:ml-auto">
                            {!archive.is_today && isAdmin && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setArchiveSuccessOnly((prev) => !prev);
                                        setStatusFilter('ALL');
                                    }}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[10px] font-black uppercase tracking-wider transition-all ${
                                        archiveSuccessOnly
                                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                                            : 'bg-lime-500/15 border-lime-500/40 text-lime-400'
                                    }`}
                                    title={t('Switch filter arsip hari sebelumnya', 'Toggle previous-day archive filter')}
                                >
                                    <span>
                                        {archiveSuccessOnly
                                            ? t('Arsip: Hanya Berhasil', 'Archive: Success Only')
                                            : t('Arsip: Tampilkan Semua', 'Archive: Show All')}
                                    </span>
                                </button>
                            )}

                            {!archive.is_today && !isAdmin ? (
                                <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border bg-emerald-500/15 border-emerald-500/40 text-emerald-400 text-[11px] font-black uppercase tracking-wider">
                                    <span>{t('ARSIP: BERHASIL', 'ARCHIVE: SUCCESS')}</span>
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[10px] font-mono font-black">
                                        {statusCounts.SUCCESS}
                                    </span>
                                </span>
                            ) : (
                                (effectiveArchiveSuccessOnly
                                    ? filterButtons.filter((b) => b.key === 'SUCCESS')
                                    : filterButtons
                                ).map((btn) => {
                                    const isActive = statusFilter === btn.key;
                                    return (
                                        <button
                                            key={btn.key}
                                            type="button"
                                            onClick={() => setStatusFilter(btn.key)}
                                            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${isActive
                                                    ? btn.activeClass
                                                    : 'bg-neutral-100 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-300 hover:border-lime-500/40'
                                                }`}
                                        >
                                            <span>{btn.label}</span>
                                            <span
                                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black ${isActive
                                                        ? btn.badgeClass
                                                        : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                                                    }`}
                                            >
                                                {statusCounts[btn.key]}
                                            </span>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>

                    <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1 flex-1">
                        {filteredRows.length > 0 ? (
                            filteredRows.map((row) => {
                                const badge =
                                    row.status === 'SUCCESS'
                                        ? {
                                            label: t('BERHASIL', 'SUCCESS'),
                                            cls: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400',
                                            icon: CheckCircle2,
                                        }
                                        : row.status === 'PENDING'
                                            ? {
                                                label: t('MENUNGGU', 'PENDING'),
                                                cls: 'bg-amber-500/15 border-amber-500/30 text-amber-400',
                                                icon: Clock,
                                            }
                                            : {
                                                label: t('GAGAL', 'FAILED'),
                                                cls: 'bg-red-500/15 border-red-500/30 text-red-400',
                                                icon: XCircle,
                                            };
                                const BadgeIcon = badge.icon;

                                return (
                                    <div
                                        key={row.id}
                                        className="p-2.5 sm:p-4 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 hover:border-lime-500/40 transition-all"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                                            <div className="flex items-center gap-1.5 sm:gap-2.5 flex-wrap min-w-0">
                                                <Phone size={14} className="text-lime-500 flex-shrink-0" />
                                                <span className="font-mono text-sm font-black text-neutral-900 dark:text-white">
                                                    {row.display_number}
                                                </span>
                                                <span
                                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-black uppercase ${badge.cls}`}
                                                >
                                                    <BadgeIcon size={11} />
                                                    {badge.label}
                                                </span>
                                                {(() => {
                                                    const latestOtp = row.otp_records[0];
                                                    const relTime = formatRelativeTime(
                                                        (latestOtp?.created_ts && latestOtp.created_ts > 0 ? latestOtp.created_ts : 0) ||
                                                        latestOtp?.created_at_iso ||
                                                        row.raw_ts ||
                                                        row.timestamp,
                                                        nowMs,
                                                        t
                                                    );
                                                    if (!relTime) return null;
                                                    const isJustNow = relTime === 'now' || relTime === 'baru saja';
                                                    return (
                                                        <span
                                                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${isJustNow
                                                                    ? 'bg-lime-500/15 text-lime-500 border border-lime-500/30'
                                                                    : 'bg-neutral-200/70 dark:bg-neutral-800/90 text-neutral-500 dark:text-neutral-400'
                                                                }`}
                                                        >
                                                            <Clock size={10} />
                                                            {relTime}
                                                        </span>
                                                    );
                                                })()}
                                                <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[10px] font-black">
                                                    {row.country} • {row.operator}
                                                </span>
                                            </div>

                                            <div className="flex items-center gap-1.5 sm:gap-2">
                                                <span className="hidden sm:inline font-mono text-[10px] text-neutral-500">{row.timestamp}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(row.copy_value, `num-${row.id}`)}
                                                    className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500 hover:text-lime-400 transition-colors"
                                                    title={t('Salin Nomor', 'Copy Number')}
                                                >
                                                    {copiedKey === `num-${row.id}` ? (
                                                        <Check size={12} className="text-lime-400" />
                                                    ) : (
                                                        <Copy size={12} />
                                                    )}
                                                </button>
                                                {row.is_local_queue && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setDeleteTarget(row)}
                                                        className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-400 hover:text-red-400 transition-colors"
                                                        title={t('Hapus Data', 'Remove Entry')}
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {row.otp_records.length > 0 ? (
                                            <div className="space-y-1.5 pt-1.5 border-t border-neutral-200/60 dark:border-neutral-800/70">
                                                {row.otp_records.map((o, idx) => {
                                                    const isNewest = idx === 0;
                                                    const hasMultiple = row.otp_records.length > 1;
                                                    const rk = otpRecordKey(o);
                                                    const ck = otpContentKey(o);
                                                    const isSeen = Boolean(o.is_read) || seenLocalSet.has(rk) || seenLocalSet.has(ck);
                                                    const isFreshUnread = isNewest && !isSeen;
                                                    const isExpanded = Boolean(expandedOtpKeys[rk]);
                                                    const displayNid = (o.nid || '').replace(/^ZX_/i, 'V3R_');
                                                    return (
                                                        <div
                                                            key={`${o.nid}-${idx}`}
                                                            onClick={() => {
                                                                markOtpAsSeen(o);
                                                                setExpandedOtpKeys((prev) => ({ ...prev, [rk]: !prev[rk] }));
                                                            }}
                                                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 sm:px-3 sm:py-2 transition-all duration-200 cursor-pointer ${isFreshUnread
                                                                    ? 'bg-lime-500/[0.08] dark:bg-lime-500/[0.09] border-lime-500/50 hover:border-lime-400 hover:bg-lime-500/[0.15] hover:shadow-md hover:shadow-lime-500/15'
                                                                    : isNewest
                                                                        ? 'bg-neutral-50/80 dark:bg-neutral-900/60 border-neutral-200/80 dark:border-neutral-800'
                                                                        : 'bg-neutral-100/60 dark:bg-neutral-950/60 border-neutral-200/70 dark:border-neutral-800/70 opacity-75'
                                                                }`}
                                                        >
                                                            <div className="min-w-0 flex-1 space-y-0.5">
                                                                <div className="flex items-center gap-1.5 overflow-hidden">
                                                                    {isFreshUnread ? (
                                                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-lime-500/20 border border-lime-500/40 text-[8.5px] sm:text-[9px] font-black uppercase tracking-wider text-lime-600 dark:text-lime-400 flex-shrink-0">
                                                                            <span className="w-1.5 h-1.5 rounded-full bg-lime-500 animate-pulse" />
                                                                            {t('OTP BARU', 'NEW OTP')}
                                                                        </span>
                                                                    ) : isNewest ? (
                                                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-[8.5px] sm:text-[9px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 flex-shrink-0">
                                                                            {hasMultiple ? t('TERBARU • DIBACA', 'LATEST • READ') : t('DIBACA', 'READ')}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-800 text-[8.5px] sm:text-[9px] font-black uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex-shrink-0">
                                                                            {t('OTP LAMA', 'OLD OTP')}
                                                                        </span>
                                                                    )}
                                                                    {(o.created_at_iso || o.created_at) && (
                                                                        <span className="inline-flex items-center gap-1 text-[9.5px] sm:text-[10px] font-mono font-bold text-neutral-500 dark:text-neutral-400 truncate">
                                                                            <Clock size={10} className="flex-shrink-0" />
                                                                            <span className="hidden sm:inline">
                                                                                {formatLocalTimestamp(
                                                                                    o.created_at_iso || o.created_at,
                                                                                    userTz,
                                                                                    o.created_at
                                                                                )}
                                                                            </span>
                                                                            <span className="sm:hidden">
                                                                                {formatLocalTimestamp(
                                                                                    o.created_at_iso || o.created_at,
                                                                                    userTz,
                                                                                    o.created_at
                                                                                ).split(' ').pop()}
                                                                            </span>
                                                                            {(() => {
                                                                                const otpRel = formatRelativeTime(
                                                                                    (o.created_ts && o.created_ts > 0 ? o.created_ts : 0) ||
                                                                                    o.created_at_iso ||
                                                                                    o.created_at,
                                                                                    nowMs,
                                                                                    t
                                                                                );
                                                                                return otpRel ? ` • ${otpRel}` : '';
                                                                            })()}
                                                                        </span>
                                                                    )}
                                                                    {displayNid && (
                                                                        <span className={`${isExpanded ? 'inline' : 'hidden sm:inline'} text-[9px] font-mono text-neutral-500/90 truncate max-w-[110px] sm:max-w-none`}>
                                                                            • {displayNid}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <p
                                                                    className={`text-[10.5px] sm:text-xs leading-tight sm:leading-snug font-mono ${isExpanded ? 'whitespace-normal break-words' : 'truncate sm:whitespace-normal sm:break-words'} ${isFreshUnread
                                                                            ? 'text-neutral-900 dark:text-neutral-100 font-semibold'
                                                                            : isNewest
                                                                                ? 'text-neutral-700 dark:text-neutral-300'
                                                                                : 'text-neutral-500 dark:text-neutral-400'
                                                                        }`}
                                                                >
                                                                    {o.otp}
                                                                </p>
                                                            </div>
                                                            {o.extracted_code && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        markOtpAsSeen(o);
                                                                        handleCopy(o.extracted_code!, `otp-${row.id}-${idx}`);
                                                                    }}
                                                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-md font-mono text-[11px] sm:text-xs font-black flex-shrink-0 transition-all ${isFreshUnread
                                                                            ? 'bg-gradient-to-r from-red-500 via-orange-500 to-amber-500 text-white shadow-md hover:brightness-110'
                                                                            : isNewest
                                                                                ? 'bg-neutral-800 dark:bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
                                                                                : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-700'
                                                                        }`}
                                                                    title={t('Salin Kode OTP', 'Copy OTP Code')}
                                                                >
                                                                    {o.extracted_code}
                                                                    {copiedKey === `otp-${row.id}-${idx}` ? <Check size={12} /> : <Copy size={12} />}
                                                                </button>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ) : row.status === 'PENDING' ? (
                                            <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-800/70 flex items-center gap-2 text-xs text-amber-400/90 font-mono">
                                                <Loader2 size={12} className="animate-spin" />
                                                <span>
                                                    {t(
                                                        `Menunggu SMS OTP masuk di range ${row.range_used || '-'}...`,
                                                        `Waiting for incoming SMS OTP on range ${row.range_used || '-'}...`
                                                    )}
                                                </span>
                                            </div>
                                        ) : (
                                            <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-800/70 flex items-center gap-2 text-xs text-red-400 font-mono">
                                                <AlertCircle size={12} />
                                                <span>
                                                    {row.error_reason ||
                                                        t('Gagal mengambil nomor / OTP tidak masuk.', 'Request failed / no OTP received.')}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        ) : (
                            <div className="py-16 text-center text-xs text-neutral-500">
                                {archive.is_today
                                    ? t('Belum ada data nomor untuk hari ini.', 'No number records for today yet.')
                                    : t('Tidak ada arsip log pada tanggal ini.', 'No archived logs on this date.')}
                            </div>
                        )}
                    </div>

                    {/* Bottom Daily Archive & .TXT Export Pill */}
                    <div className="mt-5 pt-4 border-t border-neutral-200/70 dark:border-neutral-800/80 flex items-center justify-center">
                        <div className="inline-flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-1.5 rounded-full bg-neutral-900/95 dark:bg-neutral-950 border border-neutral-700/80 shadow-lg shadow-black/25">
                            <button
                                type="button"
                                onClick={() => switchArchiveDate(archive.prev_date)}
                                disabled={!archive.prev_date || otpPolling}
                                className="p-1.5 rounded-full text-neutral-300 hover:text-white hover:bg-white/10 disabled:opacity-35 transition-colors"
                                title={t('Hari Sebelumnya', 'Previous Day')}
                            >
                                <ChevronLeft size={15} />
                            </button>

                            <span className="text-xs font-black tracking-wide text-white min-w-[125px] text-center select-none">
                                {archive.display_label || t('Hari Ini', 'Today')}
                            </span>

                            <button
                                type="button"
                                onClick={() => switchArchiveDate(archive.next_date)}
                                disabled={archive.is_today || !archive.next_date || otpPolling}
                                className="p-1.5 rounded-full text-neutral-300 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                title={t('Hari Berikutnya', 'Next Day')}
                            >
                                <ChevronRight size={15} />
                            </button>

                            <span className="h-5 w-px bg-neutral-700/80" />

                            <a
                                href={route('v3rnet.api.otps.export', {
                                    ...(archive.selected_date ? { date: archive.selected_date } : {}),
                                    tz: userTz,
                                })}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500 hover:text-neutral-950 transition-all"
                                title={t('Unduh Arsip .TXT ({nomor} | } {otp})', 'Download Archive .TXT ({number} | } {otp})')}
                            >
                                <Download size={14} />
                            </a>
                        </div>
                    </div>
                </div>
            </div>

            {deleteTarget && (
                <div
                    className="fixed inset-0 z-[1000] flex items-center justify-center p-4"
                    onClick={() => !deletingSingle && setDeleteTarget(null)}
                >
                    <div className="absolute inset-0 bg-neutral-950/80 backdrop-blur-sm" />
                    <div
                        className="relative z-10 w-full max-w-md rounded-md bg-white dark:bg-neutral-900 border border-red-500/40 p-6 shadow-2xl space-y-5"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start gap-3.5">
                            <div className="w-11 h-11 rounded-md bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-500 flex-shrink-0">
                                <AlertCircle size={22} />
                            </div>
                            <div className="space-y-1">
                                <h3 className="text-base font-black uppercase tracking-tight text-neutral-900 dark:text-white">
                                    {t('Konfirmasi Hapus Nomor?', 'Confirm Delete Number?')}
                                </h3>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                                    {t(
                                        `Tindakan ini akan menghapus ${deleteTarget.display_number} (${deleteTarget.country} • ${deleteTarget.operator}) dari daftar antrean Anda.`,
                                        `This will remove ${deleteTarget.display_number} (${deleteTarget.country} • ${deleteTarget.operator}) from your queue view.`
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                            <button
                                type="button"
                                disabled={deletingSingle}
                                onClick={() => setDeleteTarget(null)}
                                className="px-4 py-2.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 text-xs font-black uppercase tracking-wider hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                            >
                                {t('Batal', 'Cancel')}
                            </button>
                            <button
                                type="button"
                                disabled={deletingSingle}
                                onClick={() => removeQueueItem(deleteTarget.id)}
                                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-red-600/20 transition-colors"
                            >
                                {deletingSingle ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                                {t('Ya, Hapus', 'Yes, Delete')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

GetNumberIndex.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
