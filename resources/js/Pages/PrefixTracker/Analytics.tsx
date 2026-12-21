import { useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, router, usePage } from '@inertiajs/react';
import axios from 'axios';
import ServiceLogo from '@/Components/ServiceLogo';
import CountryFlag from '@/Components/CountryFlag';
import { useLang } from '@/lib/i18n';
import { useRealtimeStream } from '@/lib/useRealtimeStream';
import {
    DEFAULT_USER_TIMEZONE,
    TIMEZONE_OPTIONS,
    TimezoneMeta,
    getStoredClientTimezone,
    onClientTimezoneChange,
    resolveTimezoneMeta,
    setStoredClientTimezone,
} from '@/lib/timezone';
import {
    Activity,
    ArrowUpRight,
    BarChart3,
    Check,
    CheckCircle2,
    Clock,
    Copy,
    FastForward,
    Flame,
    Info,
    Layers,
    Radar,
    RefreshCw,
    RotateCcw,
    Search,
    ShieldCheck,
    Snowflake,
    Timer,
    TrendingUp,
    X,
    Zap,
} from 'lucide-react';

type MomentumStatus = 'hot_now' | 'flash_burst' | 'cooling_down' | 'likely_next' | 'scheduled';
type PatternType = 'flash_burst' | 'wave' | 'sustained';

interface HourlyCell {
    hour: number;
    label: string;
    probability: number;
    otp_hits: number;
    api_hits: number;
    days_active: number;
}

interface PeakHourItem {
    hour: number;
    label: string;
    window: string;
    probability: number;
    otp_hits: number;
}

interface PrefixPatternRow {
    key: string;
    service: string;
    prefix_range: string;
    digits_prefix: string;
    copy_prefix: string;
    admin_full_number: string | null;
    country: string;
    iso: string;
    operator: string;
    now_probability: number;
    next_hour_probability: number;
    peak_probability: number;
    momentum_status: MomentumStatus;
    pattern_type: PatternType;
    est_window_minutes: number;
    active_days_count: number;
    total_otp_hits: number;
    total_api_hits: number;
    sample_otp_code: string | null;
    last_hit_at: string;
    last_hit_time_wib: string;
    minutes_since_last_hit: number | null;
    win_rate?: number | null;
    avg_otp_seconds?: number | null;
    perf_samples?: number;
    peak_hours: PeakHourItem[];
    hours: HourlyCell[];
}

interface HeatmapBarItem {
    hour: number;
    label: string;
    window_label: string;
    otp_hits: number;
    api_hits: number;
    active_prefixes: number;
    intensity_pct: number;
    is_current: boolean;
    is_next: boolean;
}

interface AvailableServiceItem {
    service: string;
    prefixes_count: number;
    otp_hits: number;
    api_hits: number;
}

interface TopPrefixRef {
    service: string;
    prefix_range: string;
    probability: number;
    country: string;
}

interface TimePatternPayload {
    ok: boolean;
    tz_meta?: TimezoneMeta;
    now_wib: string;
    today_wib: string;
    current_hour_wib: number;
    current_hour_label: string;
    next_hour_wib: number;
    next_hour_label: string;
    window_days: number;
    observed_days: number;
    selected_service: string;
    available_services: AvailableServiceItem[];
    hourly_heatmap: HeatmapBarItem[];
    summary: {
        total_tracked_prefixes: number;
        hot_now_count: number;
        flash_burst_count: number;
        likely_next_hour_count: number;
        cooling_down_count: number;
        best_global_hour_wib: number;
        best_global_hour_label: string;
        top_now_prefix: TopPrefixRef | null;
        top_next_prefix: TopPrefixRef | null;
    };
    patterns: PrefixPatternRow[];
}

const WINDOW_OPTIONS = [
    { days: 1, idLabel: 'Hari Ini', enLabel: 'Today' },
    { days: 3, idLabel: '3 Hari', enLabel: '3 Days' },
    { days: 7, idLabel: '7 Hari', enLabel: '7 Days' },
    { days: 14, idLabel: '14 Hari', enLabel: '14 Days' },
];

function probTextColor(prob: number): string {
    if (prob >= 75) return 'text-lime-500 dark:text-lime-400';
    if (prob >= 50) return 'text-cyan-500 dark:text-cyan-400';
    if (prob >= 28) return 'text-amber-500 dark:text-amber-400';
    return 'text-neutral-500 dark:text-neutral-400';
}

function probBarColor(prob: number): string {
    if (prob >= 75) return 'bg-gradient-to-r from-lime-500 to-emerald-400';
    if (prob >= 50) return 'bg-gradient-to-r from-cyan-500 to-sky-400';
    if (prob >= 28) return 'bg-gradient-to-r from-amber-500 to-yellow-400';
    return 'bg-neutral-400 dark:bg-neutral-700';
}

function cellBgColor(prob: number, isCurrent: boolean, isFocused: boolean): string {
    const ring = isFocused
        ? 'ring-2 ring-cyan-400 z-10'
        : isCurrent
        ? 'ring-1 ring-white/80 dark:ring-lime-300 z-10'
        : '';

    if (prob >= 75) return `bg-lime-500 ${ring}`;
    if (prob >= 50) return `bg-emerald-500/75 ${ring}`;
    if (prob >= 25) return `bg-amber-400/70 ${ring}`;
    if (prob > 0) return `bg-cyan-500/35 ${ring}`;
    return `bg-neutral-200/80 dark:bg-neutral-800/90 ${ring}`;
}

function buildDefaultHeatmap(currentHour = 0): HeatmapBarItem[] {
    const nextHour = (currentHour + 1) % 24;
    return Array.from({ length: 24 }, (_, h) => ({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        window_label: `${String(h).padStart(2, '0')}:00 - ${String((h + 1) % 24).padStart(2, '0')}:00 WIB`,
        otp_hits: 0,
        api_hits: 0,
        active_prefixes: 0,
        intensity_pct: 0,
        is_current: h === currentHour,
        is_next: h === nextHour,
    }));
}

function buildDefaultHours(): HourlyCell[] {
    return Array.from({ length: 24 }, (_, h) => ({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        probability: 0,
        otp_hits: 0,
        api_hits: 0,
        days_active: 0,
    }));
}

function normalizePayload(raw: unknown): TimePatternPayload {
    const obj = raw && typeof raw === 'object' ? (raw as Partial<TimePatternPayload>) : {};
    const currHr = typeof obj.current_hour_wib === 'number' ? obj.current_hour_wib : 0;
    const nextHr = typeof obj.next_hour_wib === 'number' ? obj.next_hour_wib : (currHr + 1) % 24;

    const heatmap =
        Array.isArray(obj.hourly_heatmap) && obj.hourly_heatmap.length === 24
            ? obj.hourly_heatmap
            : buildDefaultHeatmap(currHr);

    const patternsRaw = Array.isArray(obj.patterns) ? obj.patterns : [];
    const patterns: PrefixPatternRow[] = patternsRaw.map((p, idx) => {
        const hours = Array.isArray(p?.hours) && p.hours.length === 24 ? p.hours : buildDefaultHours();
        const peakHours = Array.isArray(p?.peak_hours) ? p.peak_hours : [];
        return {
            key: String(p?.key || `${p?.service || 'OTHER'}|${p?.prefix_range || idx}`),
            service: String(p?.service ?? 'OTHER'),
            prefix_range: String(p?.prefix_range ?? ''),
            digits_prefix: String(p?.digits_prefix ?? ''),
            copy_prefix: String(p?.copy_prefix ?? ''),
            admin_full_number: p?.admin_full_number != null ? String(p.admin_full_number) : null,
            country: String(p?.country || 'International'),
            iso: String(p?.iso || 'UN'),
            operator: String(p?.operator || 'Mobile Carrier'),
            now_probability: Number(p?.now_probability ?? 0),
            next_hour_probability: Number(p?.next_hour_probability ?? 0),
            peak_probability: Number(p?.peak_probability ?? 0),
            momentum_status: (p?.momentum_status as MomentumStatus) || 'scheduled',
            pattern_type: (p?.pattern_type as PatternType) || 'wave',
            est_window_minutes: Number(p?.est_window_minutes ?? 15),
            active_days_count: Number(p?.active_days_count ?? 1),
            total_otp_hits: Number(p?.total_otp_hits ?? 0),
            total_api_hits: Number(p?.total_api_hits ?? 0),
            sample_otp_code: p?.sample_otp_code ?? null,
            last_hit_at: p?.last_hit_at || '',
            last_hit_time_wib: p?.last_hit_time_wib || '--:--:--',
            minutes_since_last_hit:
                typeof p?.minutes_since_last_hit === 'number' ? p.minutes_since_last_hit : null,
            win_rate: typeof p?.win_rate === 'number' ? p.win_rate : null,
            avg_otp_seconds: typeof p?.avg_otp_seconds === 'number' ? p.avg_otp_seconds : null,
            perf_samples: Number(p?.perf_samples ?? 0),
            peak_hours: peakHours,
            hours,
        };
    });

    const sum = (obj.summary && typeof obj.summary === 'object' ? obj.summary : {}) as Partial<
        TimePatternPayload['summary']
    >;

    return {
        ok: Boolean(obj.ok),
        tz_meta: obj.tz_meta,
        now_wib: obj.now_wib || '--:--:--',
        today_wib: obj.today_wib || '',
        current_hour_wib: currHr,
        current_hour_label:
            obj.current_hour_label ||
            `${String(currHr).padStart(2, '0')}:00 - ${String(nextHr).padStart(2, '0')}:00 WIB`,
        next_hour_wib: nextHr,
        next_hour_label:
            obj.next_hour_label ||
            `${String(nextHr).padStart(2, '0')}:00 - ${String((nextHr + 1) % 24).padStart(2, '0')}:00 WIB`,
        window_days: Number(obj.window_days || 7),
        observed_days: Number(obj.observed_days || 1),
        selected_service: String(obj.selected_service || 'ALL'),
        available_services: Array.isArray(obj.available_services)
            ? obj.available_services.map((s) => ({
                  service: String(s?.service ?? 'OTHER'),
                  prefixes_count: Number(s?.prefixes_count ?? 0),
                  otp_hits: Number(s?.otp_hits ?? 0),
                  api_hits: Number(s?.api_hits ?? 0),
              }))
            : [],
        hourly_heatmap: heatmap,
        summary: {
            total_tracked_prefixes: Number(sum.total_tracked_prefixes ?? patterns.length),
            hot_now_count: Number(sum.hot_now_count ?? 0),
            flash_burst_count: Number(sum.flash_burst_count ?? 0),
            likely_next_hour_count: Number(sum.likely_next_hour_count ?? 0),
            cooling_down_count: Number(sum.cooling_down_count ?? 0),
            best_global_hour_wib: Number(sum.best_global_hour_wib ?? currHr),
            best_global_hour_label:
                sum.best_global_hour_label ||
                `${String(currHr).padStart(2, '0')}:00 - ${String(nextHr).padStart(2, '0')}:00 WIB`,
            top_now_prefix: sum.top_now_prefix ?? null,
            top_next_prefix: sum.top_next_prefix ?? null,
        },
        patterns,
    };
}

export default function PrefixTimePatternAnalytics() {
    const pageProps = usePage().props as unknown as {
        initialAnalytics?: TimePatternPayload;
        initialSearch?: string;
        auth?: { user?: { is_admin?: boolean; timezone?: string } };
    };

    const isAdmin = Boolean(pageProps.auth?.user?.is_admin);
    const { t } = useLang();

    const initialNormalized = useMemo(() => normalizePayload(pageProps.initialAnalytics), [pageProps.initialAnalytics]);
    const [data, setData] = useState<TimePatternPayload>(initialNormalized);
    const [activeTz, setActiveTz] = useState<string>(() =>
        getStoredClientTimezone(
            pageProps.auth?.user?.timezone || initialNormalized.tz_meta?.tz || DEFAULT_USER_TIMEZONE
        )
    );
    const tzMeta = useMemo(() => resolveTimezoneMeta(activeTz, data.tz_meta), [activeTz, data.tz_meta]);
    const tzAbbr = tzMeta.abbr;
    const [windowDays, setWindowDays] = useState<number>(initialNormalized.window_days || 7);
    const [selectedService, setSelectedService] = useState<string>(initialNormalized.selected_service || 'ALL');
    const [statusFilter, setStatusFilter] = useState<'ALL' | MomentumStatus>('ALL');
    const [focusedHour, setFocusedHour] = useState<number | null>(null);
    const [search, setSearch] = useState<string>(pageProps.initialSearch || '');
    const [visibleCount, setVisibleCount] = useState<number>(60);
    const [copiedKey, setCopiedKey] = useState<string>('');
    const [refreshing, setRefreshing] = useState<boolean>(false);

    const inFlightRef = useRef<boolean>(false);
    const paramsRef = useRef({ days: windowDays, service: selectedService, tz: activeTz });
    paramsRef.current = { days: windowDays, service: selectedService, tz: activeTz };

    const handleCopy = (value: string, key: string) => {
        if (!value) return;
        navigator.clipboard?.writeText(value);
        setCopiedKey(key);
        setTimeout(() => {
            setCopiedKey((prev) => (prev === key ? '' : prev));
        }, 1500);
    };

    const fetchAnalytics = async (
        daysOverride?: number,
        serviceOverride?: string,
        manual = false,
        tzOverride?: string
    ) => {
        if (inFlightRef.current && !manual) return;
        inFlightRef.current = true;
        if (manual) setRefreshing(true);

        const targetDays = daysOverride ?? paramsRef.current.days;
        const targetService = serviceOverride ?? paramsRef.current.service;
        const targetTz = tzOverride ?? paramsRef.current.tz;

        try {
            const resp = await axios.get<TimePatternPayload>('/v3rnet/api/prefix-analytics', {
                params: {
                    days: targetDays,
                    service: targetService,
                    tz: targetTz,
                },
                timeout: 10000,
            });
            if (
                resp.data &&
                typeof resp.data === 'object' &&
                Array.isArray((resp.data as TimePatternPayload).patterns)
            ) {
                setData(normalizePayload(resp.data));
            }
        } catch {
            // Keep last valid snapshot on transient network hiccup
        } finally {
            inFlightRef.current = false;
            if (manual) setRefreshing(false);
        }
    };

    const realtime = useRealtimeStream<TimePatternPayload>({
        channel: 'prefix_analytics',
        params: {
            days: windowDays,
            service: selectedService,
            tz: activeTz,
        },
        onMessage: (snap) => {
            if (snap && Array.isArray(snap.patterns)) {
                setData(normalizePayload(snap));
            }
        },
    });

    // Immediately re-fetch if initial prefetched payload timezone differs from user's chosen timezone
    useEffect(() => {
        if (initialNormalized.tz_meta?.tz && initialNormalized.tz_meta.tz !== paramsRef.current.tz) {
            fetchAnalytics(paramsRef.current.days, paramsRef.current.service, true, paramsRef.current.tz);
        }
        return onClientTimezoneChange((nextTz) => {
            if (nextTz && nextTz !== paramsRef.current.tz) {
                setActiveTz(nextTz);
                paramsRef.current.tz = nextTz;
                fetchAnalytics(paramsRef.current.days, paramsRef.current.service, true, nextTz);
            }
        });
    }, []);

    // Zero HTTP polling when realtime.js SSE stream is live; fallback polling ONLY if stream is offline
    useEffect(() => {
        if (realtime.status !== 'fallback') return;
        const timer = setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchAnalytics();
            }
        }, 5000);
        return () => clearInterval(timer);
    }, [realtime.status]);

    const handleWindowChange = (days: number) => {
        setWindowDays(days);
        paramsRef.current.days = days;
        fetchAnalytics(days, selectedService, true);
    };

    const handleServiceChange = (svc: string) => {
        setSelectedService(svc);
        paramsRef.current.service = svc;
        fetchAnalytics(windowDays, svc, true);
    };

    const renderMomentumBadge = (status: MomentumStatus) => {
        switch (status) {
            case 'hot_now':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-lime-500/15 border border-lime-500/40 text-lime-600 dark:text-lime-400 text-[10px] font-black uppercase tracking-wider">
                        <Flame size={11} className="flex-shrink-0" />
                        <span>{t('Gacor Jam Ini', 'Hot This Hour')}</span>
                    </span>
                );
            case 'flash_burst':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[10px] font-black uppercase tracking-wider">
                        <Zap size={11} className="flex-shrink-0" />
                        <span>{t('Flash Burst', 'Flash Burst')}</span>
                    </span>
                );
            case 'likely_next':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-600 dark:text-cyan-400 text-[10px] font-black uppercase tracking-wider">
                        <FastForward size={11} className="flex-shrink-0" />
                        <span>{t('Potensi Jam Depan', 'Likely Next Hour')}</span>
                    </span>
                );
            case 'cooling_down':
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/12 border border-sky-500/30 text-sky-600 dark:text-sky-300 text-[10px] font-black uppercase tracking-wider">
                        <Snowflake size={11} className="flex-shrink-0" />
                        <span>{t('Baru Reda', 'Cooling Down')}</span>
                    </span>
                );
            default:
                return (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 text-[10px] font-black uppercase tracking-wider">
                        <Clock size={11} className="flex-shrink-0" />
                        <span>{t('Aktif Jam Lain', 'Other Hours')}</span>
                    </span>
                );
        }
    };

    const renderDurationTypeBadge = (patternType: PatternType, estMin: number) => {
        if (patternType === 'flash_burst') {
            return (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-500 dark:text-amber-400">
                    <Timer size={11} className="flex-shrink-0" />
                    <span>{t(`Durasi ~${estMin}m (Singkat)`, `Window ~${estMin}m (Brief)`)}</span>
                </span>
            );
        }
        if (patternType === 'wave') {
            return (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-500 dark:text-cyan-400">
                    <Activity size={11} className="flex-shrink-0" />
                    <span>{t(`Durasi ~${estMin}m (Menengah)`, `Window ~${estMin}m (Wave)`)}</span>
                </span>
            );
        }
        return (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-500 dark:text-emerald-400">
                <ShieldCheck size={11} className="flex-shrink-0" />
                <span>{t(`Durasi ~${estMin}m (Stabil)`, `Window ~${estMin}m (Sustained)`)}</span>
            </span>
        );
    };

    const formatRecencyText = (minAgo: number | null, lastTimeWib: string) => {
        if (minAgo === null) return lastTimeWib;
        if (minAgo < 1) return t('Baru saja (<1m)', 'Just now (<1m)');
        if (minAgo < 60) return t(`${minAgo}m lalu`, `${minAgo}m ago`);
        const hrs = Math.floor(minAgo / 60);
        const rem = minAgo % 60;
        return rem > 0 ? t(`${hrs}j ${rem}m lalu`, `${hrs}h ${rem}m ago`) : t(`${hrs}j lalu`, `${hrs}h ago`);
    };

    const filteredPatterns = useMemo(() => {
        const q = search.trim().toLowerCase();

        const list = data.patterns.filter((p) => {
            if (statusFilter !== 'ALL' && p.momentum_status !== statusFilter) {
                return false;
            }
            if (focusedHour !== null) {
                const hrCell = p.hours[focusedHour];
                if (!hrCell || (hrCell.probability < 12 && hrCell.otp_hits === 0 && hrCell.api_hits === 0)) {
                    return false;
                }
            }
            if (q !== '') {
                const hay = `${p.service} ${p.prefix_range} ${p.copy_prefix} ${p.country} ${p.operator} ${p.admin_full_number ?? ''}`.toLowerCase();
                if (!hay.includes(q)) {
                    return false;
                }
            }
            return true;
        });

        if (focusedHour !== null) {
            return [...list].sort((a, b) => {
                const pa = a.hours[focusedHour]?.probability ?? 0;
                const pb = b.hours[focusedHour]?.probability ?? 0;
                if (pb !== pa) return pb - pa;
                return (b.hours[focusedHour]?.otp_hits ?? 0) - (a.hours[focusedHour]?.otp_hits ?? 0);
            });
        }

        return list;
    }, [data.patterns, statusFilter, focusedHour, search]);

    const statusCounts = useMemo(() => {
        const counts = {
            ALL: data.patterns.length,
            hot_now: 0,
            flash_burst: 0,
            likely_next: 0,
            cooling_down: 0,
            scheduled: 0,
        };
        for (const p of data.patterns) {
            counts[p.momentum_status] = (counts[p.momentum_status] || 0) + 1;
        }
        return counts;
    }, [data.patterns]);

    useEffect(() => {
        setVisibleCount(60);
    }, [selectedService, statusFilter, focusedHour, search, windowDays]);

    const visiblePatterns = useMemo(
        () => filteredPatterns.slice(0, visibleCount),
        [filteredPatterns, visibleCount]
    );

    return (
        <>
            <Head title={t('Pola Jam & Probabilitas OTP', 'Prefix Time Pattern & OTP Probability')} />

            {/* Top Header */}
            <div className="mb-6 sm:mb-7 flex flex-col xl:flex-row xl:items-center justify-between gap-4 w-full max-w-full min-w-0">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-lime-500/15 border border-lime-500/30 text-[10px] font-black tracking-widest text-lime-500 dark:text-lime-400 uppercase">
                            <Activity size={12} />
                            {t('ANALISA POLA JAM & PROBABILITAS OTP', 'HOURLY PATTERN & OTP PROBABILITY ENGINE')}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[10px] font-mono font-bold text-neutral-600 dark:text-neutral-300">
                            <Clock size={11} className="text-lime-500" />
                            {tzAbbr} {data.now_wib}
                        </span>
                        <select
                            value={activeTz}
                            onChange={(e) => {
                                const nextTz = e.target.value;
                                setActiveTz(nextTz);
                                paramsRef.current.tz = nextTz;
                                setStoredClientTimezone(nextTz);
                                try {
                                    (router as unknown as { flushAll?: () => void }).flushAll?.();
                                } catch {}
                                fetchAnalytics(windowDays, selectedService, true, nextTz);
                                axios.patch(route('profile.timezone.update'), { timezone: nextTz }).catch(() => {});
                            }}
                            title={t('Ganti Zona Waktu / Jam Negara', 'Switch Operational Timezone')}
                            className="px-2.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[10px] font-bold text-lime-600 dark:text-lime-400 outline-none max-w-[175px] truncate cursor-pointer"
                        >
                            {TIMEZONE_OPTIONS.map((opt) => (
                                <option key={opt.tz} value={opt.tz}>
                                    {opt.abbr} ({opt.offsetLabel}) • {opt.tz.split('/').pop()?.replace(/_/g, ' ')}
                                </option>
                            ))}
                        </select>
                    </div>

                    <h2 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-2">
                        PREFIX TIME <span className="text-lime-500">PATTERN</span>
                    </h2>

                    {/* Navigation Switcher: Live Tracker <-> Pola Jam OTP <-> List Success Prefix */}
                    <div className="mt-3.5 flex flex-wrap items-center gap-2">
                        <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
                            <Link
                                href="/prefix-tracker"
                                className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 dark:hover:text-lime-400 transition-colors flex items-center gap-1.5"
                            >
                                <Radar size={12} className="text-lime-500" />
                                <span>{t('Live Tracker', 'Live Tracker')}</span>
                            </Link>
                            <span className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider bg-lime-500 text-neutral-950 shadow-sm shadow-lime-500/25 flex items-center gap-1.5">
                                <BarChart3 size={12} />
                                <span>{t('Pola Jam OTP', 'Time Pattern')}</span>
                            </span>
                            <Link
                                href="/list-success-prefix"
                                className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 dark:hover:text-lime-400 transition-colors flex items-center gap-1.5"
                            >
                                <CheckCircle2 size={12} className="text-lime-500" />
                                <span>{t('List Success Prefix', 'List Success Prefix')}</span>
                            </Link>
                        </div>
                    </div>
                </div>

                {/* Window Selector & Sync Button */}
                <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-1 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
                        {WINDOW_OPTIONS.map((opt) => {
                            const active = windowDays === opt.days;
                            return (
                                <button
                                    key={opt.days}
                                    type="button"
                                    onClick={() => handleWindowChange(opt.days)}
                                    className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider transition-all ${
                                        active
                                            ? 'bg-lime-500 text-neutral-950 shadow-sm shadow-lime-500/25'
                                            : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                                    }`}
                                >
                                    {t(opt.idLabel, opt.enLabel)}
                                </button>
                            );
                        })}
                    </div>

                    <button
                        type="button"
                        onClick={() => fetchAnalytics(windowDays, selectedService, true)}
                        disabled={refreshing}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-900 dark:bg-neutral-800 hover:bg-neutral-800 dark:hover:bg-neutral-700 border border-neutral-700 text-white text-xs font-black uppercase tracking-wider transition-all"
                    >
                        <RefreshCw size={13} className={refreshing ? 'animate-spin text-lime-400' : 'text-lime-400'} />
                        <span>{t('Perbarui', 'Refresh')}</span>
                    </button>
                </div>
            </div>

            <div className="space-y-5 w-full max-w-full min-w-0">
                {/* Quick Guide Notice */}
                <div className="w-full max-w-full min-w-0 rounded-md bg-lime-500/[0.07] dark:bg-lime-500/[0.08] border border-lime-500/30 px-3.5 py-2.5 flex items-start sm:items-center gap-2.5">
                    <Info size={15} className="text-lime-600 dark:text-lime-400 flex-shrink-0 mt-0.5 sm:mt-0" />
                    <p className="text-[11px] sm:text-xs font-semibold text-neutral-700 dark:text-neutral-200 leading-relaxed">
                        {t(
                            `Halaman ini melacak pola jam aktif (${tzMeta.full_label}) dan peluang munculnya OTP di setiap prefix, sehingga Anda bisa tahu jam berapa suatu prefix sedang gacor, hanya burst singkat, atau sudah mulai reda.`,
                            `This page tracks active hours (${tzMeta.full_label}) and OTP appearance probability for each prefix, so you can tell when a prefix is hot, a brief burst, or cooling down.`
                        )}
                    </p>
                </div>

                {/* 1. 4-Card Operational Intelligence Summary (2x2 on Mobile, 4-col on Desktop) */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5 w-full max-w-full min-w-0">
                    <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
                        <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
                            <span className="truncate">{t('Gacor Jam Ini', 'Hot This Hour')}</span>
                            <Flame size={14} className="text-lime-500 flex-shrink-0" />
                        </div>
                        <div className="mt-2 flex items-baseline gap-2 min-w-0">
                            <span className="text-xl sm:text-2xl font-black font-mono text-neutral-900 dark:text-white">
                                {data.summary.hot_now_count}
                            </span>
                            <span className="text-[10px] font-mono font-bold text-lime-500 truncate">
                                {data.current_hour_label}
                            </span>
                        </div>
                        <p className="mt-1 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 truncate">
                            {data.summary.top_now_prefix
                                ? `${data.summary.top_now_prefix.service} • ${data.summary.top_now_prefix.prefix_range} (${data.summary.top_now_prefix.probability}%)`
                                : t('Menunggu trafik aktif', 'Waiting for active burst')}
                        </p>
                    </div>

                    <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
                        <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
                            <span className="truncate">{t('Prediksi +1 Jam', 'Next Hour Forecast')}</span>
                            <FastForward size={14} className="text-cyan-400 flex-shrink-0" />
                        </div>
                        <div className="mt-2 flex items-baseline gap-2 min-w-0">
                            <span className="text-xl sm:text-2xl font-black font-mono text-neutral-900 dark:text-white">
                                {data.summary.likely_next_hour_count}
                            </span>
                            <span className="text-[10px] font-mono font-bold text-cyan-400 truncate">
                                {data.next_hour_label}
                            </span>
                        </div>
                        <p className="mt-1 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 truncate">
                            {data.summary.top_next_prefix
                                ? `${data.summary.top_next_prefix.service} • ${data.summary.top_next_prefix.prefix_range} (${data.summary.top_next_prefix.probability}%)`
                                : t('Berdasarkan histori jam depan', 'Based on next-hour history')}
                        </p>
                    </div>

                    <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
                        <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
                            <span className="truncate">{t('Flash Burst & Reda', 'Flash Burst & Cooled')}</span>
                            <Zap size={14} className="text-amber-400 flex-shrink-0" />
                        </div>
                        <div className="mt-2 flex items-baseline gap-2 min-w-0">
                            <span className="text-xl sm:text-2xl font-black font-mono text-amber-500 dark:text-amber-400">
                                {data.summary.flash_burst_count}
                            </span>
                            <span className="text-[10px] font-bold text-sky-400 truncate">
                                {data.summary.cooling_down_count} {t('baru reda', 'cooled down')}
                            </span>
                        </div>
                        <p className="mt-1 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 truncate">
                            {t('Deteksi jeda mati >12 menit', 'Detects >12m silent drop-offs')}
                        </p>
                    </div>

                    <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
                        <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
                            <span className="truncate">{t('Jam Puncak OTP', 'Peak OTP Window')}</span>
                            <TrendingUp size={14} className="text-emerald-400 flex-shrink-0" />
                        </div>
                        <div className="mt-2 flex items-baseline gap-2 min-w-0">
                            <span className="text-base sm:text-lg font-black font-mono text-neutral-900 dark:text-white truncate">
                                {data.summary.best_global_hour_label}
                            </span>
                        </div>
                        <p className="mt-1 text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 truncate">
                            {data.summary.total_tracked_prefixes} {t('prefix dari', 'prefixes across')} {data.observed_days}{' '}
                            {t('hari', 'days')}
                        </p>
                    </div>
                </div>

                {/* 2. Interactive 24-Hour WIB Heatmap Matrix (2x12 Grid on Mobile = Zero Clipping, 24-col on Desktop) */}
                <div className="w-full max-w-full min-w-0 overflow-hidden rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 sm:p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <BarChart3 size={15} className="text-lime-500 flex-shrink-0" />
                            <h3 className="text-xs font-black uppercase tracking-widest text-neutral-800 dark:text-neutral-100 truncate">
                                {t(`Peta Aktivitas 24 Jam (${tzAbbr})`, `24-Hour Activity Heatmap (${tzAbbr})`)}
                            </h3>
                            <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[10px] font-mono font-bold text-lime-500">
                                {selectedService}
                            </span>
                        </div>

                        {focusedHour !== null ? (
                            <button
                                type="button"
                                onClick={() => setFocusedHour(null)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-500 dark:text-cyan-300 text-[10px] font-black uppercase tracking-wider"
                            >
                                <RotateCcw size={11} />
                                <span>
                                    {t(
                                        `Filter Jam ${String(focusedHour).padStart(2, '0')}:00 • Reset`,
                                        `Hour ${String(focusedHour).padStart(2, '0')}:00 • Reset`
                                    )}
                                </span>
                            </button>
                        ) : (
                            <span className="text-[10px] font-semibold text-neutral-400">
                                {t('Ketuk blok jam untuk cek prefix gacor di jam tersebut', 'Tap any hour block to inspect prefixes active at that hour')}
                            </span>
                        )}
                    </div>

                    {/* 12 columns x 2 rows on mobile, 24 columns x 1 row on desktop */}
                    <div className="grid grid-cols-12 lg:grid-cols-[repeat(24,minmax(0,1fr))] gap-1 sm:gap-1.5 pt-1">
                        {data.hourly_heatmap.map((h) => {
                            const isSelected = focusedHour === h.hour;
                            const barHeight = h.intensity_pct > 0 ? Math.max(14, Math.round((h.intensity_pct / 100) * 44)) : 4;

                            return (
                                <button
                                    key={h.hour}
                                    type="button"
                                    onClick={() => setFocusedHour((prev) => (prev === h.hour ? null : h.hour))}
                                    title={`${h.window_label} • ${h.otp_hits} OTP • ${h.active_prefixes} Prefix`}
                                    className={`group flex flex-col items-center justify-end rounded p-1 transition-all border ${
                                        isSelected
                                            ? 'bg-cyan-500/15 border-cyan-400 ring-1 ring-cyan-400'
                                            : h.is_current
                                            ? 'bg-lime-500/12 border-lime-500/60'
                                            : h.is_next
                                            ? 'bg-cyan-500/5 border-cyan-500/30'
                                            : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200/70 dark:border-neutral-800/90 hover:border-lime-500/40'
                                    }`}
                                >
                                    <div className="h-11 w-full flex items-end justify-center">
                                        <div
                                            style={{ height: `${barHeight}px` }}
                                            className={`w-full rounded-[2px] transition-all ${
                                                isSelected
                                                    ? 'bg-cyan-400'
                                                    : h.is_current
                                                    ? 'bg-lime-500'
                                                    : h.intensity_pct >= 70
                                                    ? 'bg-emerald-400'
                                                    : h.intensity_pct >= 35
                                                    ? 'bg-lime-500/75'
                                                    : h.intensity_pct > 0
                                                    ? 'bg-cyan-500/55'
                                                    : 'bg-neutral-200 dark:bg-neutral-800'
                                            }`}
                                        />
                                    </div>
                                    <span
                                        className={`mt-1 text-[9px] font-mono font-black leading-none ${
                                            isSelected
                                                ? 'text-cyan-400'
                                                : h.is_current
                                                ? 'text-lime-500'
                                                : 'text-neutral-500 dark:text-neutral-400'
                                        }`}
                                    >
                                        {String(h.hour).padStart(2, '0')}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {/* Legend */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-neutral-200/70 dark:border-neutral-800 text-[10px] font-bold text-neutral-500 dark:text-neutral-400">
                        <div className="flex flex-wrap items-center gap-3">
                            <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-[2px] bg-lime-500 inline-block" />
                                {t(`Jam Sekarang (${tzAbbr})`, `Current Hour (${tzAbbr})`)}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-[2px] bg-emerald-400 inline-block" />
                                {t('Trafik OTP Tinggi', 'High OTP Volume')}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-[2px] bg-cyan-500/55 inline-block" />
                                {t('Trafik Menengah', 'Moderate Volume')}
                            </span>
                        </div>
                        <span className="font-mono">
                            {t('Zona Waktu: Asia/Jakarta (UTC+7)', 'Timezone: Asia/Jakarta (UTC+7)')}
                        </span>
                    </div>
                </div>

                {/* 3. Service Filter, Momentum Filter & Search Controls */}
                <div className="w-full max-w-full min-w-0 overflow-hidden rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 sm:p-4 space-y-3">
                    {/* Horizontal Service Chips */}
                    <div className="flex items-center gap-1.5 overflow-x-auto overscroll-x-contain no-scrollbar pb-0.5 w-full max-w-full">
                        <button
                            type="button"
                            onClick={() => handleServiceChange('ALL')}
                            className={`px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider whitespace-nowrap border flex items-center gap-1.5 flex-shrink-0 transition-all ${
                                selectedService === 'ALL'
                                    ? 'bg-lime-500 text-neutral-950 border-lime-400 shadow-sm shadow-lime-500/20'
                                    : 'bg-neutral-50 dark:bg-neutral-950 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/50'
                            }`}
                        >
                            <Layers size={12} />
                            <span>{t('Semua Layanan', 'All Services')}</span>
                        </button>

                        {data.available_services.map((svc) => {
                            const active = selectedService === svc.service;
                            return (
                                <button
                                    key={svc.service}
                                    type="button"
                                    onClick={() => handleServiceChange(svc.service)}
                                    className={`px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider whitespace-nowrap border flex items-center gap-1.5 flex-shrink-0 transition-all ${
                                        active
                                            ? 'bg-lime-500 text-neutral-950 border-lime-400 shadow-sm shadow-lime-500/20'
                                            : 'bg-neutral-50 dark:bg-neutral-950 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/50'
                                    }`}
                                >
                                    <ServiceLogo service={svc.service} size="sm" />
                                    <span>{svc.service}</span>
                                    <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono leading-none ${
                                            active ? 'bg-neutral-950/20 text-neutral-950' : 'bg-neutral-200 dark:bg-neutral-800 text-lime-500'
                                        }`}
                                    >
                                        {svc.prefixes_count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {/* Momentum Status Filter + Search Box */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-1.5 overflow-x-auto overscroll-x-contain no-scrollbar pb-0.5">
                            {(
                                [
                                    { key: 'ALL', label: t('Semua Status', 'All Status'), icon: Layers },
                                    { key: 'hot_now', label: t('Gacor Jam Ini', 'Hot Now'), icon: Flame },
                                    { key: 'flash_burst', label: t('Flash Burst', 'Flash Burst'), icon: Zap },
                                    { key: 'likely_next', label: t('Potensi +1 Jam', 'Likely +1h'), icon: FastForward },
                                    { key: 'cooling_down', label: t('Baru Reda', 'Cooling Down'), icon: Snowflake },
                                ] as const
                            ).map((st) => {
                                const StIcon = st.icon;
                                const active = statusFilter === st.key;
                                const cnt = statusCounts[st.key];
                                return (
                                    <button
                                        key={st.key}
                                        type="button"
                                        onClick={() => setStatusFilter(st.key)}
                                        className={`px-2.5 py-1.5 rounded-md text-[11px] font-black whitespace-nowrap border flex items-center gap-1.5 flex-shrink-0 transition-all ${
                                            active
                                                ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 border-neutral-900 dark:border-white'
                                                : 'bg-neutral-50 dark:bg-neutral-950 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/40'
                                        }`}
                                    >
                                        <StIcon size={12} />
                                        <span>{st.label}</span>
                                        <span className="text-[10px] font-mono opacity-75">({cnt})</span>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="relative w-full lg:w-72 flex-shrink-0">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                type="text"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder={t('Cari prefix, layanan, negara...', 'Search prefix, service, country...')}
                                className="w-full pl-9 pr-8 py-2 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 focus:border-lime-500 focus:ring-0 text-xs font-semibold text-neutral-900 dark:text-white"
                            />
                            {search && (
                                <button
                                    type="button"
                                    onClick={() => setSearch('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                                >
                                    <X size={13} />
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {/* 4. Prefix Time-Pattern List (Mobile Cards + Desktop Table) */}
                <div className="w-full max-w-full min-w-0 overflow-hidden rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Clock size={14} className="text-lime-500" />
                            <span className="text-xs font-black uppercase tracking-widest text-neutral-800 dark:text-neutral-100">
                                {focusedHour !== null
                                    ? t(
                                          `Peringkat Probabilitas Jam ${String(focusedHour).padStart(2, '0')}:00 ${tzAbbr}`,
                                          `Probability Ranking for ${String(focusedHour).padStart(2, '0')}:00 ${tzAbbr}`
                                      )
                                    : t('Peringkat Pola Jam Prefix', 'Prefix Probability & Active Hour Patterns')}
                            </span>
                        </div>
                        <span className="text-[11px] font-mono font-bold text-neutral-400">
                            {filteredPatterns.length} {t('prefix', 'prefixes')}
                        </span>
                    </div>

                    {filteredPatterns.length === 0 ? (
                        <div className="py-14 px-4 text-center space-y-2">
                            <BarChart3 size={28} className="mx-auto text-neutral-400" />
                            <p className="text-xs font-bold text-neutral-500 dark:text-neutral-400">
                                {t(
                                    'Belum ada pola prefix yang cocok dengan filter atau jam ini.',
                                    'No prefix time patterns match the selected filter or hour yet.'
                                )}
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* Mobile & Tablet/Small-Laptop Card Grid (Zero Horizontal Clipping) */}
                            <div className="xl:hidden grid grid-cols-1 md:grid-cols-2 gap-3 p-3 sm:p-3.5">
                                {visiblePatterns.map((p) => {
                                    const activeProb =
                                        focusedHour !== null
                                            ? p.hours[focusedHour]?.probability ?? 0
                                            : p.now_probability;

                                    return (
                                        <div
                                            key={p.key}
                                            className="rounded-md bg-neutral-50/70 dark:bg-neutral-950/60 border border-neutral-200/80 dark:border-neutral-800 p-3.5 flex flex-col justify-between gap-2.5 min-w-0"
                                        >
                                            <div className="space-y-2.5 min-w-0">
                                                {/* Row 1: Service + Range + Status */}
                                                <div className="flex items-start justify-between gap-2 min-w-0">
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <ServiceLogo service={p.service} size="sm" />
                                                        <div className="min-w-0">
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="text-[11px] font-black text-neutral-900 dark:text-white uppercase">
                                                                    {p.service}
                                                                </span>
                                                                <span className="font-mono text-sm font-black text-lime-600 dark:text-lime-400">
                                                                    {p.prefix_range}
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 min-w-0">
                                                                <CountryFlag
                                                                    iso={p.iso}
                                                                    country={p.country}
                                                                    className="w-3.5 h-2.5 rounded-[2px] flex-shrink-0"
                                                                />
                                                                <span className="font-semibold truncate">
                                                                    {p.country} • {p.operator}
                                                                </span>
                                                            </div>
                                                            {typeof p.avg_otp_seconds === 'number' && p.avg_otp_seconds > 0 && (
                                                                <div className="mt-1 flex flex-wrap items-center gap-1">
                                                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-mono font-black">
                                                                        Avg OTP: {p.avg_otp_seconds}s
                                                                    </span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="flex-shrink-0">{renderMomentumBadge(p.momentum_status)}</div>
                                                </div>

                                                {/* Admin-only repeat full number chip */}
                                                {isAdmin && p.admin_full_number && (
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopy(p.admin_full_number!, `afm-${p.key}`)}
                                                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-black border transition-colors ${
                                                                copiedKey === `afm-${p.key}`
                                                                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                                                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-500 dark:text-amber-400'
                                                            }`}
                                                        >
                                                            {copiedKey === `afm-${p.key}` ? 'COPIED' : p.admin_full_number}
                                                        </button>
                                                        <span className="text-[10px] font-mono text-neutral-400">
                                                            {formatRecencyText(p.minutes_since_last_hit, p.last_hit_time_wib)}
                                                        </span>
                                                    </div>
                                                )}

                                                {/* Row 2: Probability Meter (Now vs +1h) */}
                                                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                                                    <div>
                                                        <div className="flex items-center justify-between text-[10px] font-bold text-neutral-400">
                                                            <span>
                                                                {focusedHour !== null
                                                                    ? `${String(focusedHour).padStart(2, '0')}:00 ${tzAbbr}`
                                                                    : t('Prob. Jam Ini', 'Now Prob.')}
                                                            </span>
                                                            <span className={`font-mono text-xs font-black ${probTextColor(activeProb)}`}>
                                                                {activeProb}%
                                                            </span>
                                                        </div>
                                                        <div className="mt-1 h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                                            <div
                                                                className={`h-full rounded-full ${probBarColor(activeProb)}`}
                                                                style={{ width: `${Math.max(4, activeProb)}%` }}
                                                            />
                                                        </div>
                                                    </div>

                                                    <div>
                                                        <div className="flex items-center justify-between text-[10px] font-bold text-neutral-400">
                                                            <span>{t('Prob. +1 Jam', 'Next +1h')}</span>
                                                            <span
                                                                className={`font-mono text-xs font-black ${probTextColor(
                                                                    p.next_hour_probability
                                                                )}`}
                                                            >
                                                                {p.next_hour_probability}%
                                                            </span>
                                                        </div>
                                                        <div className="mt-1 h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                                            <div
                                                                className={`h-full rounded-full ${probBarColor(p.next_hour_probability)}`}
                                                                style={{ width: `${Math.max(4, p.next_hour_probability)}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Row 3: 24-Hour Mini Timeline Bar (00..23 WIB) */}
                                                <div className="space-y-1">
                                                    <div className="flex items-center justify-between gap-2 text-[10px]">
                                                        {renderDurationTypeBadge(p.pattern_type, p.est_window_minutes)}
                                                        <span className="font-mono text-neutral-400 flex-shrink-0">
                                                            {p.total_otp_hits} OTP • {p.active_days_count}d
                                                        </span>
                                                    </div>
                                                    <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[2px] pt-0.5">
                                                        {p.hours.map((hc) => (
                                                            <div
                                                                key={hc.hour}
                                                                title={`${hc.label} ${tzAbbr}: ${hc.probability}% (${hc.otp_hits} OTP)`}
                                                                className={`h-2.5 rounded-[1px] ${cellBgColor(
                                                                    hc.probability,
                                                                    hc.hour === data.current_hour_wib,
                                                                    focusedHour === hc.hour
                                                                )}`}
                                                            />
                                                        ))}
                                                    </div>
                                                    <div className="flex justify-between text-[8px] font-mono text-neutral-400">
                                                        <span>00</span>
                                                        <span>06</span>
                                                        <span>12</span>
                                                        <span>18</span>
                                                        <span>23 {tzAbbr}</span>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Row 4: Peak Hours + Actions */}
                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-800/80">
                                                <div className="flex flex-wrap items-center gap-1 min-w-0">
                                                    {p.peak_hours.slice(0, 2).map((pk) => (
                                                        <button
                                                            key={pk.hour}
                                                            type="button"
                                                            onClick={() =>
                                                                setFocusedHour((prev) => (prev === pk.hour ? null : pk.hour))
                                                            }
                                                            className="px-1.5 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[9px] font-mono font-bold text-neutral-700 dark:text-neutral-300 whitespace-nowrap"
                                                        >
                                                            {String(pk.hour).padStart(2, '0')}:00{' '}
                                                            <span className="text-lime-500">{pk.probability}%</span>
                                                        </button>
                                                    ))}
                                                </div>

                                                <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopy(p.copy_prefix, `mcp-${p.key}`)}
                                                        className="px-2 py-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[10px] font-mono font-black text-neutral-700 dark:text-neutral-200"
                                                    >
                                                        {copiedKey === `mcp-${p.key}` ? (
                                                            <Check size={12} className="text-lime-400" />
                                                        ) : (
                                                            p.copy_prefix
                                                        )}
                                                    </button>

                                                    <Link
                                                        href={`/get-number?range=${encodeURIComponent(p.prefix_range)}`}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-lime-500 text-neutral-950 text-[10px] font-black uppercase whitespace-nowrap"
                                                    >
                                                        <span>{t('Pakai', 'Use')}</span>
                                                        <ArrowUpRight size={12} />
                                                    </Link>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Desktop Compact 5-Column Table (Fits cleanly without horizontal clipping) */}
                            <div className="hidden xl:block overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[10px] font-black uppercase tracking-widest text-neutral-400">
                                            <th className="py-3 px-2.5 2xl:px-3.5">{t('Prefix & Wilayah', 'Prefix & Region')}</th>
                                            <th className="py-3 px-2.5 2xl:px-3.5">{t('Status & Durasi', 'Momentum & Window')}</th>
                                            <th className="py-3 px-2.5 2xl:px-3.5">{t('Probabilitas', 'Probability')}</th>
                                            <th className="py-3 px-2.5 2xl:px-3.5">{t('Pola 24 Jam & Jam Terbaik', '24h Pattern & Best Hours')}</th>
                                            <th className="py-3 px-2.5 2xl:px-3.5 text-right">{t('Aksi', 'Actions')}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-sm">
                                        {visiblePatterns.map((p) => {
                                            const activeProb =
                                                focusedHour !== null
                                                    ? p.hours[focusedHour]?.probability ?? 0
                                                    : p.now_probability;

                                            return (
                                                <tr
                                                    key={p.key}
                                                    className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors"
                                                >
                                                    {/* 1. Prefix & Region */}
                                                    <td className="py-2.5 px-2.5 2xl:px-3.5 align-top">
                                                        <div className="flex items-start gap-2.5 min-w-0">
                                                            <ServiceLogo service={p.service} size="sm" />
                                                            <div className="min-w-0">
                                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                                    <span className="text-[11px] font-black text-neutral-900 dark:text-white uppercase">
                                                                        {p.service}
                                                                    </span>
                                                                    <span className="font-mono text-xs 2xl:text-sm font-black text-lime-600 dark:text-lime-400">
                                                                        {p.prefix_range}
                                                                    </span>
                                                                </div>
                                                                <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                                                                    <CountryFlag
                                                                        iso={p.iso}
                                                                        country={p.country}
                                                                        className="w-3.5 h-2.5 rounded-[2px] flex-shrink-0"
                                                                    />
                                                                    <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 truncate max-w-[175px] 2xl:max-w-[220px]">
                                                                        {p.country} • {p.operator}
                                                                    </span>
                                                                </div>
                                                                {typeof p.avg_otp_seconds === 'number' && p.avg_otp_seconds > 0 && (
                                                                    <div className="mt-1 flex flex-wrap items-center gap-1">
                                                                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-mono font-black">
                                                                            Avg: {p.avg_otp_seconds}s
                                                                        </span>
                                                                    </div>
                                                                )}
                                                                {isAdmin && p.admin_full_number && (
                                                                    <div className="mt-1">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() =>
                                                                                handleCopy(p.admin_full_number!, `afd-${p.key}`)
                                                                            }
                                                                            title={t('Salin nomor lengkap (Admin)', 'Copy full number (Admin)')}
                                                                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black border transition-colors ${
                                                                                copiedKey === `afd-${p.key}`
                                                                                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                                                                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-500 dark:text-amber-400 hover:bg-amber-500/20'
                                                                            }`}
                                                                        >
                                                                            {copiedKey === `afd-${p.key}`
                                                                                ? 'COPIED'
                                                                                : p.admin_full_number}
                                                                        </button>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* 2. Momentum & Duration */}
                                                    <td className="py-2.5 px-2.5 2xl:px-3.5 align-top">
                                                        <div className="space-y-1">
                                                            <div>{renderMomentumBadge(p.momentum_status)}</div>
                                                            <div>{renderDurationTypeBadge(p.pattern_type, p.est_window_minutes)}</div>
                                                            <div className="text-[10px] font-mono text-neutral-400 whitespace-nowrap">
                                                                {formatRecencyText(p.minutes_since_last_hit, p.last_hit_time_wib)}
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* 3. Probability */}
                                                    <td className="py-2.5 px-2.5 2xl:px-3.5 align-top w-[132px] 2xl:w-[150px]">
                                                        <div className="space-y-1.5">
                                                            <div>
                                                                <div className="flex items-center justify-between text-[10px] font-bold">
                                                                    <span className="text-neutral-400">
                                                                        {focusedHour !== null
                                                                            ? `${String(focusedHour).padStart(2, '0')}:00 ${tzAbbr}`
                                                                            : t('Jam Ini', 'This Hour')}
                                                                    </span>
                                                                    <span className={`font-mono text-xs font-black ${probTextColor(activeProb)}`}>
                                                                        {activeProb}%
                                                                    </span>
                                                                </div>
                                                                <div className="mt-0.5 h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                                                    <div
                                                                        className={`h-full rounded-full ${probBarColor(activeProb)}`}
                                                                        style={{ width: `${Math.max(4, activeProb)}%` }}
                                                                    />
                                                                </div>
                                                            </div>

                                                            <div className="flex items-center justify-between text-[10px] font-mono text-neutral-400">
                                                                <span>{t('+1 Jam:', 'Next +1h:')}</span>
                                                                <span className={`font-black ${probTextColor(p.next_hour_probability)}`}>
                                                                    {p.next_hour_probability}%
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* 4. 24h Sparkbar + Compact Best Hours */}
                                                    <td className="py-2.5 px-2.5 2xl:px-3.5 align-top min-w-[190px] max-w-[245px]">
                                                        <div className="space-y-1.5">
                                                            <div className="space-y-0.5">
                                                                <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[2px]">
                                                                    {p.hours.map((hc) => (
                                                                        <button
                                                                            key={hc.hour}
                                                                            type="button"
                                                                            onClick={() =>
                                                                                setFocusedHour((prev) => (prev === hc.hour ? null : hc.hour))
                                                                            }
                                                                            title={`${hc.label} ${tzAbbr} • ${hc.probability}% • ${hc.otp_hits} OTP`}
                                                                            className={`h-3 rounded-[1px] transition-transform hover:scale-y-125 ${cellBgColor(
                                                                                hc.probability,
                                                                                hc.hour === data.current_hour_wib,
                                                                                focusedHour === hc.hour
                                                                            )}`}
                                                                        />
                                                                    ))}
                                                                </div>
                                                                <div className="flex items-center justify-between text-[9px] font-mono text-neutral-400">
                                                                    <span>00 • 06 • 12 • 18</span>
                                                                    <span>
                                                                        {p.total_otp_hits} OTP ({p.active_days_count}d)
                                                                    </span>
                                                                </div>
                                                            </div>

                                                            {p.peak_hours.length > 0 && (
                                                                <div className="flex flex-wrap items-center gap-1">
                                                                    {p.peak_hours.slice(0, 3).map((pk) => (
                                                                        <button
                                                                            key={pk.hour}
                                                                            type="button"
                                                                            onClick={() =>
                                                                                setFocusedHour((prev) => (prev === pk.hour ? null : pk.hour))
                                                                            }
                                                                            className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:border-lime-500/40 border border-neutral-200 dark:border-neutral-700 text-[9px] font-mono font-bold text-neutral-700 dark:text-neutral-200 whitespace-nowrap"
                                                                        >
                                                                            {String(pk.hour).padStart(2, '0')}:00{' '}
                                                                            <span className="text-lime-500">{pk.probability}%</span>
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>

                                                    {/* 5. Actions */}
                                                    <td className="py-2.5 px-2.5 2xl:px-3.5 text-right align-top whitespace-nowrap">
                                                        <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleCopy(p.copy_prefix, `dcp-${p.key}`)}
                                                                className="px-2 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 text-[10px] font-mono font-black transition-colors whitespace-nowrap"
                                                                title={t('Salin +Prefix', 'Copy +Prefix')}
                                                            >
                                                                {copiedKey === `dcp-${p.key}` ? (
                                                                    <Check size={13} className="text-lime-400" />
                                                                ) : (
                                                                    p.copy_prefix
                                                                )}
                                                            </button>

                                                            <button
                                                                type="button"
                                                                onClick={() => handleCopy(p.prefix_range, `dcr-${p.key}`)}
                                                                className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 transition-colors flex-shrink-0"
                                                                title={t('Salin Range XXX', 'Copy Range XXX')}
                                                            >
                                                                {copiedKey === `dcr-${p.key}` ? (
                                                                    <Check size={13} className="text-lime-400" />
                                                                ) : (
                                                                    <Copy size={13} />
                                                                )}
                                                            </button>

                                                            <Link
                                                                href={`/get-number?range=${encodeURIComponent(p.prefix_range)}`}
                                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-wider transition-colors whitespace-nowrap flex-shrink-0"
                                                            >
                                                                <span>{t('Pakai', 'Use')}</span>
                                                                <ArrowUpRight size={12} />
                                                            </Link>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {filteredPatterns.length > visibleCount && (
                                <div className="p-3.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-center">
                                    <button
                                        type="button"
                                        onClick={() => setVisibleCount((prev) => prev + 60)}
                                        className="px-4 py-2 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:border-lime-500/50 border border-neutral-200 dark:border-neutral-700 text-xs font-black uppercase tracking-wider text-neutral-800 dark:text-neutral-100 transition-colors"
                                    >
                                        {t(
                                            `Tampilkan Lebih Banyak (${visiblePatterns.length}/${filteredPatterns.length})`,
                                            `Load More (${visiblePatterns.length}/${filteredPatterns.length})`
                                        )}
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </>
    );
}

PrefixTimePatternAnalytics.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
