import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import CountryFlag from '@/Components/CountryFlag';
import ServiceLogo from '@/Components/ServiceLogo';
import StyledDatePicker from '@/Components/StyledDatePicker';
import { useLang } from '@/lib/i18n';
import { useRealtimeStream } from '@/lib/useRealtimeStream';
import {
    DEFAULT_USER_TIMEZONE,
    TimezoneMeta,
    getStoredClientTimezone,
    onClientTimezoneChange,
    resolveTimezoneMeta,
} from '@/lib/timezone';
import {
    BarChart3,
    Calendar,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Clock,
    Copy,
    Flame,
    Layers,
    Phone,
    Radar,
    RefreshCw,
    Search,
    X,
} from 'lucide-react';

interface CountrySummaryItem {
    country: string;
    iso: string;
    code: string;
    count: number;
    unique_numbers_count: number;
    percent: number;
}

interface PlatformSummaryItem {
    platform: string;
    count: number;
    unique_numbers_count: number;
    percent: number;
}

interface AvailableDateItem {
    date: string;
    count: number;
    unique_numbers_count: number;
}

interface SuccessOtpRow {
    id: number;
    number: string;
    digits: string;
    otp: string;
    extracted_code?: string | null;
    platform?: string;
    hit_count?: number;
    country: string;
    iso: string;
    date_local?: string;
    time_local?: string;
    otp_created_at?: string;
    created_at_iso?: string;
    created_ts?: number;
}

interface GroupedNumberCard {
    digits: string;
    number: string;
    country: string;
    iso: string;
    hit_count: number;
    latest_ts: number;
    latest_timestamp: string;
    latest_iso: string;
    platforms: string[];
    otp_records: SuccessOtpRow[];
}

interface SuccessPrefixPayload {
    ok: boolean;
    tz_meta?: TimezoneMeta;
    now_wib: string;
    selected_date?: string;
    today_date?: string;
    yesterday_date?: string;
    available_dates?: AvailableDateItem[];
    total_count: number;
    unique_numbers_count: number;
    unique_countries_count: number;
    countries: CountrySummaryItem[];
    platforms?: PlatformSummaryItem[];
    items: SuccessOtpRow[];
}

function getLocalTodayYmd(tz: string): string {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).formatToParts(new Date());
        const y = parts.find((p) => p.type === 'year')?.value;
        const m = parts.find((p) => p.type === 'month')?.value;
        const d = parts.find((p) => p.type === 'day')?.value;
        if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
        // fallback below
    }
    return new Date().toISOString().slice(0, 10);
}

function shiftYmd(ymd: string, deltaDays: number): string {
    const [y, m, d] = ymd.split('-').map((n) => parseInt(n, 10));
    const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + deltaDays));
    return dt.toISOString().slice(0, 10);
}

function formatShortDate(ymd: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
    const [y, m, d] = ymd.split('-').map((n) => parseInt(n, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function formatRelativeTime(
    raw: number | string | undefined,
    nowMs: number,
    t: (id: string, en: string) => string
): string {
    let ts = 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        ts = raw;
    } else if (typeof raw === 'string' && raw.trim()) {
        const parsed = Date.parse(raw);
        if (Number.isFinite(parsed)) ts = parsed;
    }
    if (ts <= 0) return '';
    const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
    if (diffSec < 45) return t('baru saja', 'now');
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t(`${diffMin}m lalu`, `${diffMin}m ago`);
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t(`${diffHr}j lalu`, `${diffHr}h ago`);
    const diffDay = Math.floor(diffHr / 24);
    return t(`${diffDay}h lalu`, `${diffDay}d ago`);
}

function normalizeSuccessPayload(raw: unknown): SuccessPrefixPayload {
    const obj = raw && typeof raw === 'object' ? (raw as Partial<SuccessPrefixPayload>) : {};
    const items = Array.isArray(obj.items) ? obj.items : [];
    const countries = Array.isArray(obj.countries) ? obj.countries : [];
    const platforms = Array.isArray(obj.platforms) ? obj.platforms : [];
    const available_dates = Array.isArray(obj.available_dates) ? obj.available_dates : [];

    return {
        ok: Boolean(obj.ok ?? true),
        tz_meta: obj.tz_meta,
        now_wib: obj.now_wib || '--:--:--',
        selected_date: obj.selected_date || 'ALL',
        today_date: obj.today_date,
        yesterday_date: obj.yesterday_date,
        available_dates,
        total_count: Number(obj.total_count ?? items.length),
        unique_numbers_count: Number(obj.unique_numbers_count ?? items.length),
        unique_countries_count: Number(obj.unique_countries_count ?? countries.length),
        countries,
        platforms,
        items,
    };
}

export default function SuccessPrefixList() {
    const pageProps = usePage().props as unknown as {
        initialSuccess?: SuccessPrefixPayload;
        auth?: { user?: { is_admin?: boolean; timezone?: string } };
    };
    const { t } = useLang();

    const initialNormalized = useMemo(
        () => normalizeSuccessPayload(pageProps.initialSuccess),
        [pageProps.initialSuccess]
    );

    const [data, setData] = useState<SuccessPrefixPayload>(initialNormalized);
    const [activeTz, setActiveTz] = useState<string>(() =>
        getStoredClientTimezone(
            pageProps.auth?.user?.timezone || initialNormalized.tz_meta?.tz || DEFAULT_USER_TIMEZONE
        )
    );
    const activeTzRef = useRef<string>(activeTz);
    activeTzRef.current = activeTz;
    const tzMeta = useMemo(() => resolveTimezoneMeta(activeTz, data.tz_meta), [activeTz, data.tz_meta]);
    const tzAbbr = tzMeta.abbr;

    const todayYmd = data.today_date || getLocalTodayYmd(activeTz);
    const yesterdayYmd = data.yesterday_date || shiftYmd(todayYmd, -1);

    const [selectedDate, setSelectedDate] = useState<string>(() => initialNormalized.selected_date || 'ALL');
    const selectedDateRef = useRef<string>(selectedDate);
    selectedDateRef.current = selectedDate;

    const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
    const [selectedPlatform, setSelectedPlatform] = useState<string>('ALL');
    const [showAllCountries, setShowAllCountries] = useState<boolean>(false);
    const [onlyMultiHit, setOnlyMultiHit] = useState<boolean>(false);
    const [search, setSearch] = useState<string>('');
    const [page, setPage] = useState<number>(1);
    const [copiedKey, setCopiedKey] = useState<string>('');
    const [expandedOtpIds, setExpandedOtpIds] = useState<Record<number, boolean>>({});
    const [refreshing, setRefreshing] = useState<boolean>(false);
    const [nowMs, setNowMs] = useState<number>(() => Date.now());

    const inFlightRef = useRef<boolean>(false);
    const PAGE_SIZE = 50;

    useEffect(() => {
        const id = setInterval(() => setNowMs(Date.now()), 30000);
        return () => clearInterval(id);
    }, []);

    const handleCopy = (value: string, key: string) => {
        if (!value) return;
        navigator.clipboard?.writeText(value);
        setCopiedKey(key);
        setTimeout(() => {
            setCopiedKey((prev) => (prev === key ? '' : prev));
        }, 1500);
    };

    const fetchSuccessList = async (manual = false, tzOverride?: string, dateOverride?: string) => {
        if (inFlightRef.current && !manual) return;
        inFlightRef.current = true;
        if (manual) setRefreshing(true);

        const targetTz = tzOverride ?? activeTzRef.current;
        const targetDate = dateOverride ?? selectedDateRef.current;
        const params: Record<string, string> = { tz: targetTz };
        if (targetDate && targetDate !== 'ALL') {
            params.date = targetDate;
        }

        try {
            const resp = await axios.get<SuccessPrefixPayload>(route('v3rnet.api.prefix-success'), {
                params,
                timeout: 10000,
            });
            if (resp.data && Array.isArray(resp.data.items)) {
                setData(normalizeSuccessPayload(resp.data));
            }
        } catch {
            // Keep existing snapshot on transient error
        } finally {
            inFlightRef.current = false;
            if (manual) setRefreshing(false);
        }
    };

    const handleSelectDate = (nextDate: string) => {
        const cleaned = nextDate && /^\d{4}-\d{2}-\d{2}$/.test(nextDate) ? nextDate : 'ALL';
        setSelectedDate(cleaned);
        selectedDateRef.current = cleaned;
        setPage(1);
        fetchSuccessList(true, activeTzRef.current, cleaned);
    };

    const isLiveDate = selectedDate === 'ALL' || selectedDate === todayYmd;

    const realtime = useRealtimeStream<SuccessPrefixPayload>({
        channel: 'prefix_success',
        params: { tz: activeTz, date: selectedDate },
        enabled: isLiveDate,
        onMessage: (snap) => {
            if (snap && Array.isArray(snap.items)) {
                const snapDate = snap.selected_date || 'ALL';
                if (snapDate === selectedDateRef.current) {
                    setData(normalizeSuccessPayload(snap));
                }
            }
        },
    });

    useEffect(() => {
        return onClientTimezoneChange((nextTz) => {
            if (nextTz && nextTz !== activeTzRef.current) {
                setActiveTz(nextTz);
                activeTzRef.current = nextTz;
                fetchSuccessList(true, nextTz, selectedDateRef.current);
            }
        });
    }, []);

    useEffect(() => {
        if (!isLiveDate || realtime.status !== 'fallback') return;
        const timer = setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchSuccessList(false);
            }
        }, 5000);
        return () => clearInterval(timer);
    }, [realtime.status, isLiveDate]);

    const dateCountMap = useMemo(() => {
        const map = new Map<string, AvailableDateItem>();
        (data.available_dates || []).forEach((d) => map.set(d.date, d));
        return map;
    }, [data.available_dates]);

    const totalAllDatesCount = useMemo(() => {
        if (!data.available_dates || data.available_dates.length === 0) return data.total_count;
        return data.available_dates.reduce((acc, d) => acc + d.count, 0);
    }, [data.available_dates, data.total_count]);

    const visibleCountries = useMemo(() => {
        if (showAllCountries || data.countries.length <= 8) {
            return data.countries;
        }
        return data.countries.slice(0, 8);
    }, [data.countries, showAllCountries]);

    const platformsList = useMemo(() => {
        if (data.platforms && data.platforms.length > 0) return data.platforms;
        const agg = new Map<string, { platform: string; count: number; nums: Set<string> }>();
        for (const item of data.items) {
            const p = (item.platform || 'OTHER').toUpperCase();
            if (!agg.has(p)) {
                agg.set(p, { platform: p, count: 0, nums: new Set() });
            }
            const cur = agg.get(p)!;
            cur.count++;
            cur.nums.add(item.digits);
        }
        const total = data.items.length || 1;
        return Array.from(agg.values())
            .map((x) => ({
                platform: x.platform,
                count: x.count,
                unique_numbers_count: x.nums.size,
                percent: Math.round((x.count / total) * 1000) / 10,
            }))
            .sort((a, b) => b.count - a.count);
    }, [data.platforms, data.items]);

    // Filter raw OTP rows by country, platform, and search
    const filteredItems = useMemo(() => {
        const countryUpper = selectedCountry.trim().toUpperCase();
        const platformUpper = selectedPlatform.trim().toUpperCase();
        const q = search.trim().toLowerCase();
        const qDigits = q.replace(/\D+/g, '');

        return data.items.filter((item) => {
            if (countryUpper !== 'ALL' && item.country.toUpperCase() !== countryUpper) {
                return false;
            }
            const itemPlat = (item.platform || 'OTHER').toUpperCase();
            if (platformUpper !== 'ALL' && itemPlat !== platformUpper) {
                return false;
            }
            if (!q) return true;
            if (qDigits.length >= 2 && item.digits.includes(qDigits)) {
                return true;
            }
            return (
                item.number.toLowerCase().includes(q) ||
                item.otp.toLowerCase().includes(q) ||
                (item.extracted_code || '').toLowerCase().includes(q) ||
                item.country.toLowerCase().includes(q) ||
                itemPlat.toLowerCase().includes(q)
            );
        });
    }, [data.items, selectedCountry, selectedPlatform, search]);

    // Group OTP rows by phone number (Get Number card style with Hit Count)
    const groupedNumbers = useMemo<GroupedNumberCard[]>(() => {
        const map = new Map<string, GroupedNumberCard>();
        for (const item of filteredItems) {
            const existing = map.get(item.digits);
            const plat = (item.platform || 'OTHER').toUpperCase();
            const ts = item.created_ts || 0;
            const timestamp = item.otp_created_at || item.time_local || '';
            const iso = item.created_at_iso || '';

            if (!existing) {
                map.set(item.digits, {
                    digits: item.digits,
                    number: item.number,
                    country: item.country,
                    iso: item.iso,
                    hit_count: 1,
                    latest_ts: ts,
                    latest_timestamp: timestamp,
                    latest_iso: iso,
                    platforms: [plat],
                    otp_records: [item],
                });
            } else {
                existing.otp_records.push(item);
                existing.hit_count = existing.otp_records.length;
                if (!existing.platforms.includes(plat)) {
                    existing.platforms.push(plat);
                }
                if (ts > existing.latest_ts) {
                    existing.latest_ts = ts;
                    existing.latest_timestamp = timestamp;
                    existing.latest_iso = iso;
                }
            }
        }

        let list = Array.from(map.values());
        if (onlyMultiHit) {
            list = list.filter((g) => g.hit_count >= 2);
        }
        return list;
    }, [filteredItems, onlyMultiHit]);

    const multiHitNumbersCount = useMemo(() => {
        const counts = new Map<string, number>();
        for (const item of filteredItems) {
            counts.set(item.digits, (counts.get(item.digits) || 0) + 1);
        }
        let multi = 0;
        counts.forEach((v) => {
            if (v >= 2) multi++;
        });
        return multi;
    }, [filteredItems]);

    useEffect(() => {
        setPage(1);
    }, [selectedCountry, selectedPlatform, onlyMultiHit, search]);

    const totalPages = Math.max(1, Math.ceil(groupedNumbers.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedGroups = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return groupedNumbers.slice(start, start + PAGE_SIZE);
    }, [groupedNumbers, safePage]);

    const uniqueFilteredNumbers = useMemo(
        () => groupedNumbers.map((g) => g.number),
        [groupedNumbers]
    );

    const activeDateLabel =
        selectedDate === 'ALL'
            ? t('Semua Tanggal', 'All Dates')
            : selectedDate === todayYmd
                ? `${t('Hari Ini', 'Today')} (${formatShortDate(todayYmd)})`
                : selectedDate === yesterdayYmd
                    ? `${t('Kemarin', 'Yesterday')} (${formatShortDate(yesterdayYmd)})`
                    : formatShortDate(selectedDate);

    return (
        <>
            <Head title={t('List Success Prefix (Admin)', 'List Success Prefix (Admin)')} />

            {/* Top Header */}
            <div className="mb-6 sm:mb-7 flex flex-col xl:flex-row xl:items-center justify-between gap-4 w-full max-w-full min-w-0">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-lime-500/15 border border-lime-500/30 text-[10px] font-black tracking-widest text-lime-500 dark:text-lime-400 uppercase">
                            <CheckCircle2 size={12} />
                            {t('REKAP NOMOR & PESAN OTP PENGGUNA (ADMIN)', 'USER SUCCESSFUL OTP NUMBERS & MESSAGES (ADMIN)')}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[10px] font-mono font-bold text-neutral-600 dark:text-neutral-300">
                            <Clock size={11} className="text-lime-500" />
                            {isLiveDate && realtime.isLive ? (
                                <span className="text-emerald-500 font-black">LIVE •</span>
                            ) : null}
                            {tzAbbr} {data.now_wib}
                        </span>
                    </div>

                    <h2 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-2">
                        LIST SUCCESS <span className="text-lime-500">PREFIX</span>
                    </h2>

                    {/* Admin Prefix Branch Switcher */}
                    <div className="mt-3.5 flex flex-wrap items-center gap-2">
                        <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
                            <Link
                                href="/prefix-tracker"
                                className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 dark:hover:text-lime-400 transition-colors flex items-center gap-1.5"
                            >
                                <Radar size={12} className="text-lime-500" />
                                <span>{t('Live Tracker', 'Live Tracker')}</span>
                            </Link>
                            <Link
                                href="/prefix-analytics"
                                className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 dark:hover:text-lime-400 transition-colors flex items-center gap-1.5"
                            >
                                <BarChart3 size={12} className="text-lime-500" />
                                <span>{t('Pola Jam OTP', 'Time Pattern')}</span>
                            </Link>
                            <span className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider bg-lime-500 text-neutral-950 shadow-sm shadow-lime-500/25 flex items-center gap-1.5">
                                <CheckCircle2 size={12} />
                                <span>{t('List Success Prefix', 'List Success Prefix')}</span>
                            </span>
                        </div>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="px-3.5 py-2 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center gap-3 text-xs font-mono">
                        <div>
                            <span className="text-[10px] font-black uppercase text-neutral-400 block">
                                {t('Total Hit OTP', 'Total OTP Hits')}
                            </span>
                            <span className="text-sm font-black text-lime-500">
                                {data.total_count.toLocaleString()}
                            </span>
                        </div>
                        <div className="w-px h-6 bg-neutral-200 dark:bg-neutral-800" />
                        <div>
                            <span className="text-[10px] font-black uppercase text-neutral-400 block">
                                {t('Nomor Unik', 'Unique Numbers')}
                            </span>
                            <span className="text-sm font-black text-neutral-900 dark:text-white">
                                {data.unique_numbers_count.toLocaleString()}
                            </span>
                        </div>
                        <div className="w-px h-6 bg-neutral-200 dark:bg-neutral-800" />
                        <div>
                            <span className="text-[10px] font-black uppercase text-neutral-400 block">
                                {t('Multi-Hit', 'Multi-Hit')}
                            </span>
                            <span className="text-sm font-black text-amber-500">
                                {multiHitNumbersCount.toLocaleString()}
                            </span>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => fetchSuccessList(true)}
                        disabled={refreshing}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-lime-500 hover:bg-lime-400 disabled:opacity-60 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-lime-500/15"
                    >
                        <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                        {t('Refresh', 'Refresh')}
                    </button>
                </div>
            </div>

            <div className="space-y-4 w-full max-w-full min-w-0">
                {/* 1. Date Filter Strip (Semua / Hari Ini / Kemarin / Calendar Picker) */}
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-neutral-400 mr-1">
                            <Calendar size={12} className="text-lime-500" />
                            {t('Tanggal', 'Date')}:
                        </span>

                        <button
                            type="button"
                            onClick={() => handleSelectDate('ALL')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${
                                selectedDate === 'ALL'
                                    ? 'bg-lime-500 text-neutral-950 border-lime-500 shadow-sm shadow-lime-500/20'
                                    : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-lime-500/40'
                            }`}
                        >
                            <span>{t('Semua', 'All')}</span>
                            <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                    selectedDate === 'ALL'
                                        ? 'bg-neutral-950/20 text-neutral-950'
                                        : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                                }`}
                            >
                                {totalAllDatesCount}
                            </span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handleSelectDate(todayYmd)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${
                                selectedDate === todayYmd
                                    ? 'bg-emerald-500 text-neutral-950 border-emerald-500 shadow-sm shadow-emerald-500/20'
                                    : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-emerald-500/40'
                            }`}
                        >
                            <span>{t('Hari Ini', 'Today')}</span>
                            <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                    selectedDate === todayYmd
                                        ? 'bg-neutral-950/20 text-neutral-950'
                                        : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                                }`}
                            >
                                {dateCountMap.get(todayYmd)?.count ?? 0}
                            </span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handleSelectDate(yesterdayYmd)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${
                                selectedDate === yesterdayYmd
                                    ? 'bg-cyan-500 text-neutral-950 border-cyan-500 shadow-sm shadow-cyan-500/20'
                                    : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-cyan-500/40'
                            }`}
                        >
                            <span>{t('Kemarin', 'Yesterday')}</span>
                            <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                    selectedDate === yesterdayYmd
                                        ? 'bg-neutral-950/20 text-neutral-950'
                                        : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                                }`}
                            >
                                {dateCountMap.get(yesterdayYmd)?.count ?? 0}
                            </span>
                        </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-0.5">
                            <button
                                type="button"
                                onClick={() =>
                                    handleSelectDate(
                                        selectedDate === 'ALL' ? yesterdayYmd : shiftYmd(selectedDate, -1)
                                    )
                                }
                                title={t('Hari Sebelumnya', 'Previous Day')}
                                className="p-1.5 rounded text-neutral-500 hover:text-lime-500 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition-colors"
                            >
                                <ChevronLeft size={14} />
                            </button>
                            <span className="px-2.5 text-[11px] font-mono font-bold text-neutral-700 dark:text-neutral-200 whitespace-nowrap">
                                {activeDateLabel}
                            </span>
                            <button
                                type="button"
                                disabled={selectedDate === 'ALL' || selectedDate >= todayYmd}
                                onClick={() => handleSelectDate(shiftYmd(selectedDate, 1))}
                                title={t('Hari Berikutnya', 'Next Day')}
                                className="p-1.5 rounded text-neutral-500 hover:text-lime-500 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors"
                            >
                                <ChevronRight size={14} />
                            </button>
                        </div>

                        <StyledDatePicker
                            value={selectedDate === 'ALL' ? todayYmd : selectedDate}
                            max={todayYmd}
                            onChange={(ymd) => handleSelectDate(ymd)}
                            todayLabel={t('Hari Ini', 'Today')}
                        />
                    </div>
                </div>

                {/* 2. Platform Filter Bar */}
                {platformsList.length > 0 && (
                    <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-neutral-400">
                                <Layers size={12} className="text-lime-500" />
                                {t(
                                    `Filter Platform (${platformsList.length} Terdeteksi)`,
                                    `Platform Filter (${platformsList.length} Detected)`
                                )}
                            </span>
                            {selectedPlatform !== 'ALL' && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedPlatform('ALL')}
                                    className="text-[10px] font-black uppercase text-lime-500 hover:underline"
                                >
                                    {t('Reset Platform', 'Clear Platform')} ({selectedPlatform})
                                </button>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => setSelectedPlatform('ALL')}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${
                                    selectedPlatform === 'ALL'
                                        ? 'bg-lime-500 text-neutral-950 border-lime-500'
                                        : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-lime-500/40'
                                }`}
                            >
                                <span>{t('SEMUA', 'ALL')}</span>
                                <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                        selectedPlatform === 'ALL'
                                            ? 'bg-neutral-950/20 text-neutral-950'
                                            : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                                    }`}
                                >
                                    {data.total_count}
                                </span>
                            </button>

                            {platformsList.map((p) => {
                                const active = selectedPlatform.toUpperCase() === p.platform.toUpperCase();
                                return (
                                    <button
                                        key={p.platform}
                                        type="button"
                                        onClick={() => setSelectedPlatform(active ? 'ALL' : p.platform)}
                                        className={`inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${
                                            active
                                                ? 'bg-lime-500/15 border-lime-500 text-neutral-900 dark:text-white shadow-sm shadow-lime-500/10'
                                                : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-lime-500/40'
                                        }`}
                                    >
                                        <ServiceLogo service={p.platform} size="sm" />
                                        <span>{p.platform}</span>
                                        <span className="px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-[10px] font-mono text-lime-600 dark:text-lime-400">
                                            {p.count}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* 3. Menu Negara (Bendera + Nama Negara seperti Prefix Tracker) */}
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400">
                            {t(
                                `Menu Negara OTP Sukses (${data.countries.length} Negara — Klik untuk Filter)`,
                                `Successful OTP Countries (${data.countries.length} Countries — Click to Filter)`
                            )}
                        </span>
                        <div className="flex items-center gap-2">
                            {selectedCountry !== 'ALL' && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedCountry('ALL')}
                                    className="text-[10px] font-black uppercase text-lime-500 hover:underline"
                                >
                                    {t('Reset Negara', 'Clear Country')} ({selectedCountry})
                                </button>
                            )}
                            {data.countries.length > 8 && (
                                <button
                                    type="button"
                                    onClick={() => setShowAllCountries((prev) => !prev)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-black uppercase text-neutral-600 dark:text-neutral-300 hover:text-lime-500 transition-colors"
                                >
                                    {showAllCountries ? (
                                        <>
                                            <span>{t('Ringkas (Top 8)', 'Compact (Top 8)')}</span>
                                            <ChevronUp size={12} />
                                        </>
                                    ) : (
                                        <>
                                            <span>
                                                {t(
                                                    `Semua Negara (${data.countries.length})`,
                                                    `All Countries (${data.countries.length})`
                                                )}
                                            </span>
                                            <ChevronDown size={12} />
                                        </>
                                    )}
                                </button>
                            )}
                        </div>
                    </div>

                    {visibleCountries.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {visibleCountries.map((c) => {
                                const active = selectedCountry.toUpperCase() === c.country.toUpperCase();
                                return (
                                    <button
                                        key={c.country}
                                        type="button"
                                        onClick={() => setSelectedCountry(active ? 'ALL' : c.country)}
                                        className={`p-2.5 rounded-md border text-left transition-all ${
                                            active
                                                ? 'bg-lime-500/15 border-lime-500 text-neutral-900 dark:text-white shadow-sm shadow-lime-500/10'
                                                : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/40'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <CountryFlag
                                                    iso={c.iso}
                                                    country={c.country}
                                                    className="w-4 h-3 rounded-[2px] flex-shrink-0"
                                                />
                                                <span className="text-xs font-black truncate">{c.country}</span>
                                            </div>
                                            <span className="text-[10px] font-mono font-black text-lime-500">
                                                {c.percent}%
                                            </span>
                                        </div>
                                        <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-neutral-400">
                                            <span>
                                                {c.unique_numbers_count} {t('Nomor', 'Nums')}
                                            </span>
                                            <span className="font-mono text-emerald-400">
                                                {c.count} OTP
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="text-xs text-neutral-500 py-2">
                            {t(
                                'Belum ada nomor pengguna yang menerima OTP pada tanggal ini.',
                                'No user numbers have received OTPs on this date.'
                            )}
                        </p>
                    )}
                </div>

                {/* 4. Search, Multi-Hit Toggle & Quick Copy Bar */}
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                    <div className="relative flex-1">
                        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder={t(
                                'Cari nomor (+628...), kode OTP, platform, atau isi pesan...',
                                'Search phone (+628...), OTP code, platform, or message...'
                            )}
                            className="w-full pl-10 pr-8 py-2 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm font-medium outline-none focus:ring-2 focus:ring-lime-500"
                        />
                        {search && (
                            <button
                                type="button"
                                onClick={() => setSearch('')}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setOnlyMultiHit((prev) => !prev)}
                            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-md border text-[10px] font-black uppercase tracking-wider transition-all ${
                                onlyMultiHit
                                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-400'
                                    : 'bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-500 dark:text-neutral-300 hover:border-amber-500/40'
                            }`}
                            title={t('Tampilkan hanya nomor yang hit >= 2 kali', 'Show only numbers with >= 2 OTP hits')}
                        >
                            <Flame size={12} className={onlyMultiHit ? 'text-amber-400' : 'text-neutral-400'} />
                            <span>
                                {t('Multi-Hit ≥2', 'Multi-Hit ≥2')} ({multiHitNumbersCount})
                            </span>
                        </button>

                        <span className="px-2.5 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] font-black text-neutral-600 dark:text-neutral-300">
                            {groupedNumbers.length.toLocaleString()} {t('Nomor', 'Nums')} •{' '}
                            {filteredItems.length.toLocaleString()} OTP
                        </span>

                        <button
                            type="button"
                            disabled={uniqueFilteredNumbers.length === 0}
                            onClick={() => handleCopy(uniqueFilteredNumbers.join('\n'), 'copy-all-numbers')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-lime-500 hover:bg-lime-400 disabled:opacity-40 text-neutral-950 text-[11px] font-black uppercase tracking-wider transition-all"
                        >
                            {copiedKey === 'copy-all-numbers' ? <Check size={13} /> : <Copy size={13} />}
                            {copiedKey === 'copy-all-numbers'
                                ? t('Tersalin!', 'Copied!')
                                : `${t('Salin Nomor', 'Copy Numbers')} (${uniqueFilteredNumbers.length})`}
                        </button>
                    </div>
                </div>

                {/* 5. Get Number Style Cards (Nomor + Hit Badge + Jam + Platform + OTP Code) */}
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 sm:p-5">
                    {pagedGroups.length > 0 ? (
                        <>
                            <div className="space-y-3">
                                {pagedGroups.map((group) => {
                                    const isMultiHit = group.hit_count >= 2;
                                    const relTime = formatRelativeTime(
                                        group.latest_ts || group.latest_iso,
                                        nowMs,
                                        t
                                    );
                                    const isJustNow = relTime === 'now' || relTime === 'baru saja';

                                    return (
                                        <div
                                            key={group.digits}
                                            className="p-2.5 sm:p-4 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 hover:border-lime-500/40 transition-all"
                                        >
                                            {/* Card Header: Exact Get Number Style */}
                                            <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                                                <div className="flex items-center gap-1.5 sm:gap-2.5 flex-wrap min-w-0">
                                                    <Phone size={14} className="text-lime-500 flex-shrink-0" />
                                                    <span className="font-mono text-sm font-black text-neutral-900 dark:text-white">
                                                        {group.number}
                                                    </span>

                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-black uppercase bg-emerald-500/15 border-emerald-500/30 text-emerald-500 dark:text-emerald-400">
                                                        <CheckCircle2 size={11} />
                                                        {t('BERHASIL', 'SUCCESS')}
                                                    </span>

                                                    {/* HIT Count Badge */}
                                                    <span
                                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-black uppercase font-mono ${
                                                            isMultiHit
                                                                ? 'bg-gradient-to-r from-amber-500/20 to-orange-500/20 border-amber-500/45 text-amber-600 dark:text-amber-300'
                                                                : 'bg-neutral-200/70 dark:bg-neutral-800/90 border-neutral-300/70 dark:border-neutral-700/70 text-neutral-600 dark:text-neutral-300'
                                                        }`}
                                                        title={t(
                                                            `Nomor ini memunculkan OTP sebanyak ${group.hit_count} kali`,
                                                            `This number received OTP ${group.hit_count} times`
                                                        )}
                                                    >
                                                        {isMultiHit && <Flame size={10} className="text-amber-500" />}
                                                        {group.hit_count}x {isMultiHit ? 'HIT' : 'OTP'}
                                                    </span>

                                                    {relTime && (
                                                        <span
                                                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                                                                isJustNow
                                                                    ? 'bg-lime-500/15 text-lime-600 dark:text-lime-400 border border-lime-500/30'
                                                                    : 'bg-neutral-200/70 dark:bg-neutral-800/90 text-neutral-500 dark:text-neutral-400'
                                                            }`}
                                                        >
                                                            <Clock size={10} />
                                                            {relTime}
                                                        </span>
                                                    )}

                                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 text-[10px] font-black">
                                                        <CountryFlag
                                                            iso={group.iso}
                                                            country={group.country}
                                                            className="w-3.5 h-2.5 rounded-[2px] flex-shrink-0"
                                                        />
                                                        {group.country}
                                                    </span>
                                                </div>

                                                <div className="flex items-center gap-1.5 sm:gap-2">
                                                    {group.latest_timestamp && (
                                                        <span className="hidden sm:inline font-mono text-[10px] text-neutral-500">
                                                            {group.latest_timestamp}
                                                        </span>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopy(group.number, `num-${group.digits}`)}
                                                        className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500 hover:text-lime-500 transition-colors"
                                                        title={t('Salin Nomor', 'Copy Number')}
                                                    >
                                                        {copiedKey === `num-${group.digits}` ? (
                                                            <Check size={12} className="text-lime-500" />
                                                        ) : (
                                                            <Copy size={12} />
                                                        )}
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Inner OTP Records List: Exact Get Number Style */}
                                            <div className="space-y-1.5 pt-1.5 border-t border-neutral-200/60 dark:border-neutral-800/70">
                                                {group.otp_records.map((o, idx) => {
                                                    const isNewest = idx === 0;
                                                    const hasMultiple = group.otp_records.length > 1;
                                                    const hitIndex = group.otp_records.length - idx;
                                                    const plat = (o.platform || 'OTHER').toUpperCase();
                                                    const isExpanded = Boolean(expandedOtpIds[o.id]);
                                                    const otpRel = formatRelativeTime(
                                                        o.created_ts || o.created_at_iso,
                                                        nowMs,
                                                        t
                                                    );
                                                    const otpTimeFull = o.otp_created_at || o.time_local || '';
                                                    const otpTimeShort = o.time_local || otpTimeFull.split(' ').pop() || '';

                                                    return (
                                                        <div
                                                            key={o.id}
                                                            onClick={() =>
                                                                setExpandedOtpIds((prev) => ({
                                                                    ...prev,
                                                                    [o.id]: !prev[o.id],
                                                                }))
                                                            }
                                                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 sm:px-3 sm:py-2 transition-all duration-200 cursor-pointer ${
                                                                isNewest && isJustNow
                                                                    ? 'bg-lime-500/[0.08] dark:bg-lime-500/[0.09] border-lime-500/50 hover:border-lime-400 hover:bg-lime-500/[0.15]'
                                                                    : isNewest
                                                                        ? 'bg-white/90 dark:bg-neutral-900/60 border-neutral-200/80 dark:border-neutral-800 hover:border-lime-500/35'
                                                                        : 'bg-neutral-100/60 dark:bg-neutral-950/60 border-neutral-200/70 dark:border-neutral-800/70 opacity-80 hover:opacity-100'
                                                            }`}
                                                        >
                                                            <div className="min-w-0 flex-1 space-y-1">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <ServiceLogo service={plat} size="sm" />
                                                                    <span className="text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
                                                                        {plat}
                                                                    </span>

                                                                    {hasMultiple && (
                                                                        <span
                                                                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[8.5px] sm:text-[9px] font-black uppercase tracking-wider font-mono ${
                                                                                isNewest
                                                                                    ? 'bg-amber-500/20 border border-amber-500/35 text-amber-600 dark:text-amber-300'
                                                                                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'
                                                                            }`}
                                                                        >
                                                                            HIT #{hitIndex}
                                                                        </span>
                                                                    )}

                                                                    {otpTimeFull && (
                                                                        <span className="inline-flex items-center gap-1 text-[9.5px] sm:text-[10px] font-mono font-bold text-neutral-500 dark:text-neutral-400">
                                                                            <Clock size={10} className="flex-shrink-0" />
                                                                            <span className="hidden sm:inline">
                                                                                {otpTimeFull}
                                                                            </span>
                                                                            <span className="sm:hidden">
                                                                                {otpTimeShort}
                                                                            </span>
                                                                            {otpRel ? ` • ${otpRel}` : ''}
                                                                        </span>
                                                                    )}
                                                                </div>

                                                                <p
                                                                    className={`text-[10.5px] sm:text-xs leading-tight sm:leading-snug font-mono ${
                                                                        isExpanded
                                                                            ? 'whitespace-normal break-words'
                                                                            : 'truncate sm:whitespace-normal sm:break-words'
                                                                    } ${
                                                                        isNewest
                                                                            ? 'text-neutral-800 dark:text-neutral-100 font-semibold'
                                                                            : 'text-neutral-600 dark:text-neutral-400'
                                                                    }`}
                                                                >
                                                                    {o.otp}
                                                                </p>
                                                            </div>

                                                            <div className="flex items-center gap-1.5 flex-shrink-0">
                                                                {o.extracted_code ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleCopy(o.extracted_code!, `code-${o.id}`);
                                                                        }}
                                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-md font-mono text-[11px] sm:text-xs font-black transition-all ${
                                                                            isNewest && isJustNow
                                                                                ? 'bg-gradient-to-r from-red-500 via-orange-500 to-amber-500 text-white shadow-md hover:brightness-110'
                                                                                : isNewest
                                                                                    ? 'bg-neutral-800 dark:bg-neutral-800 text-neutral-100 hover:bg-neutral-700'
                                                                                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-700'
                                                                        }`}
                                                                        title={t('Salin Kode OTP', 'Copy OTP Code')}
                                                                    >
                                                                        {o.extracted_code}
                                                                        {copiedKey === `code-${o.id}` ? (
                                                                            <Check size={12} />
                                                                        ) : (
                                                                            <Copy size={12} />
                                                                        )}
                                                                    </button>
                                                                ) : (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleCopy(o.otp, `msg-${o.id}`);
                                                                        }}
                                                                        className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500 hover:text-lime-500 transition-colors"
                                                                        title={t('Salin Pesan OTP', 'Copy OTP Message')}
                                                                    >
                                                                        {copiedKey === `msg-${o.id}` ? (
                                                                            <Check size={12} className="text-lime-500" />
                                                                        ) : (
                                                                            <Copy size={12} />
                                                                        )}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Pagination Footer */}
                            {totalPages > 1 && (
                                <div className="mt-4 pt-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 text-xs">
                                    <span className="font-mono text-neutral-500">
                                        {t(
                                            `Halaman ${safePage} dari ${totalPages}`,
                                            `Page ${safePage} of ${totalPages}`
                                        )}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            disabled={safePage <= 1}
                                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                                            className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 disabled:opacity-40 hover:text-lime-500 transition-colors"
                                        >
                                            <ChevronLeft size={15} />
                                        </button>
                                        <button
                                            type="button"
                                            disabled={safePage >= totalPages}
                                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                            className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 disabled:opacity-40 hover:text-lime-500 transition-colors"
                                        >
                                            <ChevronRight size={15} />
                                        </button>
                                    </div>
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="py-16 text-center px-4">
                            <p className="text-sm font-bold text-neutral-500">
                                {selectedCountry !== 'ALL' ||
                                selectedPlatform !== 'ALL' ||
                                onlyMultiHit ||
                                selectedDate !== 'ALL' ||
                                search.trim()
                                    ? t(
                                          'Tidak ada nomor atau pesan OTP yang cocok dengan filter saat ini.',
                                          'No phone numbers or OTP messages match your current filters.'
                                      )
                                    : t(
                                          'Belum ada nomor pengguna yang berhasil memunculkan OTP.',
                                          'No user phone numbers have received an OTP yet.'
                                      )}
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </>
    );
}

SuccessPrefixList.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
