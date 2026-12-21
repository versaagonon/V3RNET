import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import CountryFlag from '@/Components/CountryFlag';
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
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Clock,
    Copy,
    MessageSquareText,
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

interface SuccessOtpRow {
    id: number;
    number: string;
    digits: string;
    otp: string;
    country: string;
    iso: string;
}

interface SuccessPrefixPayload {
    ok: boolean;
    tz_meta?: TimezoneMeta;
    now_wib: string;
    total_count: number;
    unique_numbers_count: number;
    unique_countries_count: number;
    countries: CountrySummaryItem[];
    items: SuccessOtpRow[];
}

function normalizeSuccessPayload(raw: unknown): SuccessPrefixPayload {
    const obj = raw && typeof raw === 'object' ? (raw as Partial<SuccessPrefixPayload>) : {};
    const items = Array.isArray(obj.items) ? obj.items : [];
    const countries = Array.isArray(obj.countries) ? obj.countries : [];

    return {
        ok: Boolean(obj.ok ?? true),
        tz_meta: obj.tz_meta,
        now_wib: obj.now_wib || '--:--:--',
        total_count: Number(obj.total_count ?? items.length),
        unique_numbers_count: Number(obj.unique_numbers_count ?? items.length),
        unique_countries_count: Number(obj.unique_countries_count ?? countries.length),
        countries,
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

    const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
    const [showAllCountries, setShowAllCountries] = useState<boolean>(false);
    const [search, setSearch] = useState<string>('');
    const [page, setPage] = useState<number>(1);
    const [copiedKey, setCopiedKey] = useState<string>('');
    const [refreshing, setRefreshing] = useState<boolean>(false);

    const inFlightRef = useRef<boolean>(false);
    const PAGE_SIZE = 100;

    const handleCopy = (value: string, key: string) => {
        if (!value) return;
        navigator.clipboard?.writeText(value);
        setCopiedKey(key);
        setTimeout(() => {
            setCopiedKey((prev) => (prev === key ? '' : prev));
        }, 1500);
    };

    const fetchSuccessList = async (manual = false, tzOverride?: string) => {
        if (inFlightRef.current && !manual) return;
        inFlightRef.current = true;
        if (manual) setRefreshing(true);

        const targetTz = tzOverride ?? activeTzRef.current;
        try {
            const resp = await axios.get<SuccessPrefixPayload>(route('v3rnet.api.prefix-success'), {
                params: { tz: targetTz },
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

    const realtime = useRealtimeStream<SuccessPrefixPayload>({
        channel: 'prefix_success',
        params: { tz: activeTz },
        onMessage: (snap) => {
            if (snap && Array.isArray(snap.items)) {
                setData(normalizeSuccessPayload(snap));
            }
        },
    });

    useEffect(() => {
        return onClientTimezoneChange((nextTz) => {
            if (nextTz && nextTz !== activeTzRef.current) {
                setActiveTz(nextTz);
                activeTzRef.current = nextTz;
                fetchSuccessList(true, nextTz);
            }
        });
    }, []);

    useEffect(() => {
        if (realtime.status !== 'fallback') return;
        const timer = setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchSuccessList(false);
            }
        }, 5000);
        return () => clearInterval(timer);
    }, [realtime.status]);

    const visibleCountries = useMemo(() => {
        if (showAllCountries || data.countries.length <= 8) {
            return data.countries;
        }
        return data.countries.slice(0, 8);
    }, [data.countries, showAllCountries]);

    const filteredItems = useMemo(() => {
        const countryUpper = selectedCountry.trim().toUpperCase();
        const q = search.trim().toLowerCase();
        const qDigits = q.replace(/\D+/g, '');

        return data.items.filter((item) => {
            if (countryUpper !== 'ALL' && item.country.toUpperCase() !== countryUpper) {
                return false;
            }
            if (!q) return true;
            if (qDigits.length >= 2 && item.digits.includes(qDigits)) {
                return true;
            }
            return (
                item.number.toLowerCase().includes(q) ||
                item.otp.toLowerCase().includes(q) ||
                item.country.toLowerCase().includes(q)
            );
        });
    }, [data.items, selectedCountry, search]);

    useEffect(() => {
        setPage(1);
    }, [selectedCountry, search]);

    const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedItems = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredItems.slice(start, start + PAGE_SIZE);
    }, [filteredItems, safePage]);

    const uniqueFilteredNumbers = useMemo(() => {
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of filteredItems) {
            if (!seen.has(item.number)) {
                seen.add(item.number);
                out.push(item.number);
            }
        }
        return out;
    }, [filteredItems]);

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
                            {realtime.isLive ? 'LIVE • ' : ''}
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
                                {t('Total OTP Masuk', 'Total OTPs')}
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
                {/* 1. Menu Negara (Bendera + Nama Negara seperti Prefix Tracker — Klik untuk Filter) */}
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
                                                {t(`Semua Negara (${data.countries.length})`, `All Countries (${data.countries.length})`)}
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
                            {t('Belum ada nomor pengguna yang menerima OTP.', 'No user numbers have received OTPs yet.')}
                        </p>
                    )}
                </div>

                {/* 2. Search & Quick Copy Bar */}
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                    <div className="relative flex-1">
                        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder={t(
                                'Cari nomor (+628...) atau isi teks pesan OTP...',
                                'Search phone number (+628...) or OTP message text...'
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
                        <span className="px-2.5 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] font-black text-neutral-600 dark:text-neutral-300">
                            {filteredItems.length.toLocaleString()} {t('Data', 'Rows')}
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

                {/* 3. Clean List: HANYA Nomor & Pesan OTP */}
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                    {pagedItems.length > 0 ? (
                        <>
                            {/* Mobile Clean Cards (Nomor + Pesan OTP saja) */}
                            <div className="md:hidden divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
                                {pagedItems.map((item) => (
                                    <div key={`m-${item.id}`} className="p-3.5 space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-mono text-sm font-black text-lime-600 dark:text-lime-400">
                                                {item.number}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => handleCopy(item.number, `mn-${item.id}`)}
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-black uppercase text-neutral-600 dark:text-neutral-300 hover:text-lime-500"
                                            >
                                                {copiedKey === `mn-${item.id}` ? (
                                                    <Check size={11} className="text-lime-500" />
                                                ) : (
                                                    <Copy size={11} />
                                                )}
                                                {copiedKey === `mn-${item.id}` ? 'OK' : t('Salin', 'Copy')}
                                            </button>
                                        </div>

                                        <div
                                            onClick={() => handleCopy(item.otp, `mo-${item.id}`)}
                                            title={t('Klik untuk salin pesan OTP', 'Click to copy OTP message')}
                                            className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 text-xs font-mono text-neutral-800 dark:text-neutral-200 break-words cursor-pointer hover:border-lime-500/40 transition-colors"
                                        >
                                            {item.otp}
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {/* Desktop Clean 2-Column Table: Nomor & Pesan OTP */}
                            <div className="hidden md:block overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[10px] font-black uppercase tracking-widest text-neutral-400">
                                            <th className="py-3 px-4 w-64">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <Phone size={12} className="text-lime-500" />
                                                    {t('Nomor', 'Phone Number')}
                                                </span>
                                            </th>
                                            <th className="py-3 px-4">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <MessageSquareText size={12} className="text-lime-500" />
                                                    {t('Pesan OTP', 'OTP Message')}
                                                </span>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-sm">
                                        {pagedItems.map((item) => (
                                            <tr
                                                key={item.id}
                                                className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors"
                                            >
                                                <td className="py-3 px-4 align-top whitespace-nowrap">
                                                    <div className="inline-flex items-center gap-2">
                                                        <span className="font-mono text-sm font-black text-lime-600 dark:text-lime-400">
                                                            {item.number}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopy(item.number, `n-${item.id}`)}
                                                            title={t('Salin Nomor', 'Copy Number')}
                                                            className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 hover:text-lime-500 transition-colors"
                                                        >
                                                            {copiedKey === `n-${item.id}` ? (
                                                                <Check size={12} className="text-lime-500" />
                                                            ) : (
                                                                <Copy size={12} />
                                                            )}
                                                        </button>
                                                    </div>
                                                </td>
                                                <td className="py-3 px-4 align-top">
                                                    <div className="flex items-start justify-between gap-3">
                                                        <p className="font-mono text-xs sm:text-[13px] text-neutral-800 dark:text-neutral-200 break-words leading-relaxed">
                                                            {item.otp}
                                                        </p>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopy(item.otp, `o-${item.id}`)}
                                                            title={t('Salin Pesan OTP', 'Copy OTP Message')}
                                                            className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 hover:text-lime-500 transition-colors flex-shrink-0"
                                                        >
                                                            {copiedKey === `o-${item.id}` ? (
                                                                <Check size={12} className="text-lime-500" />
                                                            ) : (
                                                                <Copy size={12} />
                                                            )}
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Pagination Footer */}
                            {totalPages > 1 && (
                                <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 text-xs">
                                    <span className="font-mono text-neutral-500">
                                        {t(`Halaman ${safePage} dari ${totalPages}`, `Page ${safePage} of ${totalPages}`)}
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
                                {selectedCountry !== 'ALL' || search.trim()
                                    ? t(
                                          'Tidak ada nomor atau pesan OTP yang cocok dengan filter negara/pencarian saat ini.',
                                          'No phone numbers or OTP messages match your current country/search filter.'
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
