import { ReactNode, useEffect, useMemo, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import { useLang } from '@/lib/i18n';
import {
    ArrowLeft,
    Award,
    Crown,
    Flame,
    Medal,
    RefreshCw,
    Trophy,
    Users,
} from 'lucide-react';

interface LeaderboardEntry {
    id: number;
    rank: number;
    name: string;
    username: string;
    avatar_url: string | null;
    role: string;
    total_hits: number;
    total_numbers: number;
    hit_rate: number;
    is_me: boolean;
}

interface LeaderboardPayload {
    period: 'all' | '30d' | '7d' | 'today';
    total_participants: number;
    entries: LeaderboardEntry[];
    me: LeaderboardEntry;
    generated_at: string;
}

function AvatarCircle({
    entry,
    sizeClass = 'w-12 h-12',
    ringClass = 'border-neutral-300 dark:border-neutral-700',
    textSizeClass = 'text-sm',
}: {
    entry: LeaderboardEntry;
    sizeClass?: string;
    ringClass?: string;
    textSizeClass?: string;
}) {
    const [imgError, setImgError] = useState(false);

    useEffect(() => {
        setImgError(false);
    }, [entry.avatar_url]);

    if (entry.avatar_url && !imgError) {
        return (
            <img
                src={entry.avatar_url}
                alt={entry.name}
                onError={() => setImgError(true)}
                className={`${sizeClass} rounded-full object-cover border-2 ${ringClass} flex-shrink-0`}
            />
        );
    }

    return (
        <div
            className={`${sizeClass} rounded-full flex items-center justify-center font-black uppercase border-2 ${ringClass} bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 ${textSizeClass} flex-shrink-0`}
        >
            {(entry.name || 'U').slice(0, 2)}
        </div>
    );
}

function RoleTag({ role }: { role: string }) {
    if (role === 'vvip') {
        return (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[8px] sm:text-[9px] font-black uppercase tracking-wider flex-shrink-0">
                VVIP
            </span>
        );
    }
    if (role === 'admin') {
        return (
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 text-[8px] sm:text-[9px] font-black uppercase tracking-wider flex-shrink-0">
                ADMIN
            </span>
        );
    }
    return null;
}

export default function LeaderboardIndex() {
    const { initialLeaderboard } = usePage().props as unknown as { initialLeaderboard: LeaderboardPayload };
    const { t } = useLang();

    const [data, setData] = useState<LeaderboardPayload>(initialLeaderboard);
    const [period, setPeriod] = useState<'all' | '30d' | '7d' | 'today'>(initialLeaderboard?.period || 'all');
    const [loading, setLoading] = useState(false);

    const periodOptions: { key: 'all' | '30d' | '7d' | 'today'; label: string }[] = [
        { key: 'all', label: t('Semua Waktu', 'All Time') },
        { key: '30d', label: t('30 Hari', '30 Days') },
        { key: '7d', label: t('7 Hari', '7 Days') },
        { key: 'today', label: t('Hari Ini', 'Today') },
    ];

    const fetchLeaderboard = async (nextPeriod: 'all' | '30d' | '7d' | 'today') => {
        setPeriod(nextPeriod);
        setLoading(true);
        try {
            const res = await axios.get<LeaderboardPayload>(route('v3rnet.api.leaderboard'), {
                params: { limit: 20, period: nextPeriod },
                timeout: 8000,
            });
            if (res.data?.entries) {
                setData(res.data);
            }
        } catch {
            // Keep existing view silently if network drops
        } finally {
            setLoading(false);
        }
    };

    const entries = data?.entries ?? [];
    const first = entries[0] ?? null;
    const second = entries[1] ?? null;
    const third = entries[2] ?? null;
    const restEntries = entries.slice(3, 20);

    const maxHits = useMemo(() => {
        const highest = entries.reduce((acc, item) => Math.max(acc, item.total_hits), 0);
        return highest > 0 ? highest : 1;
    }, [entries]);

    // Display order for 3-column podium: #2 (left), #1 (center), #3 (right)
    const podiumSlots = [
        { entry: second, place: 2 as const },
        { entry: first, place: 1 as const },
        { entry: third, place: 3 as const },
    ];

    const me = data?.me;

    return (
        <>
            <Head title={t('Leaderboard OTP', 'OTP Leaderboard')} />

            <div className="max-w-5xl mx-auto pb-44 sm:pb-40 lg:pb-28 space-y-6 sm:space-y-8">
                {/* Header */}
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                    <div>
                        <Link
                            href={route('dashboard')}
                            className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-neutral-500 hover:text-lime-500 transition-colors mb-2"
                        >
                            <ArrowLeft size={14} />
                            {t('Kembali ke Beranda', 'Back to Dashboard')}
                        </Link>
                        <div className="flex items-center gap-2.5">
                            <span className="text-[10px] font-black tracking-[0.28em] text-amber-400 uppercase">
                                {t('PERINGKAT TOP 20', 'TOP 20 RANKING')}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[10px] font-bold text-neutral-600 dark:text-neutral-300">
                                <Users size={11} />
                                {data?.total_participants ?? 0} {t('User', 'Users')}
                            </span>
                        </div>
                        <h1 className="text-3xl sm:text-4xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
                            OTP <span className="text-lime-500">LEADERBOARD</span>
                        </h1>
                    </div>

                    {/* Period Switcher + Refresh */}
                    <div className="flex items-center gap-2 flex-wrap">
                        <div className="inline-flex items-center p-1 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                            {periodOptions.map((opt) => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    onClick={() => fetchLeaderboard(opt.key)}
                                    className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
                                        period === opt.key
                                            ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                            : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                                    }`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        <button
                            type="button"
                            onClick={() => fetchLeaderboard(period)}
                            disabled={loading}
                            title={t('Muat Ulang', 'Refresh')}
                            className="p-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-lime-500 transition-colors"
                        >
                            <RefreshCw size={15} className={loading ? 'animate-spin text-lime-500' : ''} />
                        </button>
                    </div>
                </div>

                {/* Top 3 Podium Stage (background-free) */}
                {entries.length > 0 && (
                    <section className="pt-1 pb-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
                            <div className="flex items-center gap-2">
                                <Trophy size={16} className="text-amber-400" />
                                <h2 className="text-xs sm:text-sm font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200">
                                    {t('Podium Juara OTP', 'Top 3 Champions Podium')}
                                </h2>
                            </div>
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-neutral-400">
                                <Flame size={12} className="text-amber-400" />
                                {t('Berdasarkan OTP Masuk & Hit Rate', 'Ranked by OTP Hits & Hit Rate')}
                            </span>
                        </div>

                        <div className="grid grid-cols-3 items-end gap-2 sm:gap-5 pt-2">
                            {podiumSlots.map(({ entry, place }) => {
                                if (!entry) {
                                    return (
                                        <div
                                            key={`empty-${place}`}
                                            className="px-2 py-4 flex flex-col items-center justify-end text-center bg-transparent"
                                        >
                                            <div className="w-11 h-11 sm:w-16 sm:h-16 rounded-full border border-dashed border-neutral-300 dark:border-neutral-800 flex items-center justify-center text-xs font-black text-neutral-500">
                                                #{place}
                                            </div>
                                            <span className="mt-2 text-[11px] font-semibold text-neutral-500">—</span>
                                        </div>
                                    );
                                }

                                const isFirst = place === 1;
                                const isSecond = place === 2;

                                const ringClass = isFirst
                                    ? 'border-amber-400 shadow-[0_0_25px_rgba(251,191,36,0.28)]'
                                    : isSecond
                                    ? 'border-slate-300 shadow-[0_0_18px_rgba(203,213,225,0.18)]'
                                    : 'border-orange-400 shadow-[0_0_18px_rgba(251,146,60,0.18)]';

                                const elevationClass = isFirst
                                    ? 'pb-6 sm:pb-8'
                                    : isSecond
                                    ? 'pb-2.5 sm:pb-4'
                                    : 'pb-0';

                                const accentDividerClass = isFirst
                                    ? 'border-amber-400/50'
                                    : isSecond
                                    ? 'border-slate-400/40'
                                    : 'border-orange-400/40';

                                const badgeClass = isFirst
                                    ? 'bg-amber-400 text-neutral-950'
                                    : isSecond
                                    ? 'bg-slate-300 text-neutral-950'
                                    : 'bg-orange-400 text-neutral-950';

                                return (
                                    <div
                                        key={entry.id}
                                        className={`relative px-1.5 sm:px-3 pt-2 flex flex-col items-center justify-end text-center bg-transparent transition-all ${elevationClass}`}
                                    >
                                        {isFirst && (
                                            <div className="mb-1.5 sm:mb-2 text-amber-400 flex items-center justify-center">
                                                <Crown size={22} className="sm:w-7 sm:h-7 drop-shadow" />
                                            </div>
                                        )}

                                        <div className="relative mb-2.5 sm:mb-3">
                                            <AvatarCircle
                                                entry={entry}
                                                sizeClass={isFirst ? 'w-14 h-14 sm:w-20 sm:h-20' : 'w-11 h-11 sm:w-16 sm:h-16'}
                                                ringClass={ringClass}
                                                textSizeClass={isFirst ? 'text-base sm:text-xl' : 'text-xs sm:text-base'}
                                            />
                                            <span
                                                className={`absolute -bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-black shadow ${badgeClass}`}
                                            >
                                                #{place}
                                            </span>
                                        </div>

                                        <div className="w-full min-w-0 mt-1 space-y-1">
                                            <div className="flex items-center justify-center gap-1 min-w-0">
                                                <p className="text-[11px] sm:text-sm font-black text-neutral-900 dark:text-white truncate">
                                                    {entry.name}
                                                </p>
                                            </div>

                                            <div className="flex items-center justify-center gap-1 flex-wrap">
                                                <RoleTag role={entry.role} />
                                                {entry.is_me && (
                                                    <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[8px] font-black uppercase">
                                                        {t('KAMU', 'YOU')}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div className={`w-full mt-2.5 pt-2.5 border-t-2 ${accentDividerClass} space-y-1`}>
                                            <p className={`${isFirst ? 'text-base sm:text-2xl' : 'text-sm sm:text-xl'} font-black italic tracking-tight text-lime-500 leading-none`}>
                                                {entry.total_hits.toLocaleString()}
                                                <span className="text-[9px] sm:text-[11px] not-italic font-bold text-neutral-400 ml-1">
                                                    OTP
                                                </span>
                                            </p>
                                            <span className="inline-block px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[9px] sm:text-[11px] font-black font-mono">
                                                {entry.hit_rate.toFixed(1)}% {t('Rate', 'Rate')}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* Ranks #4 to #20 List */}
                <section className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2">
                            <Award size={16} className="text-lime-500" />
                            <h2 className="text-xs sm:text-sm font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200">
                                {t('Peringkat #4 – #20', 'Ranks #4 – #20')}
                            </h2>
                        </div>
                        <span className="text-[10px] font-mono font-bold text-neutral-400">
                            {entries.length} / 20
                        </span>
                    </div>

                    {entries.length === 0 ? (
                        <div className="py-12 text-center text-xs text-neutral-500 font-semibold">
                            {t('Belum ada data OTP pada periode ini.', 'No OTP data recorded in this period yet.')}
                        </div>
                    ) : restEntries.length === 0 ? (
                        <div className="py-8 text-center text-xs text-neutral-500 font-semibold">
                            {t('Semua user saat ini sudah masuk di Podium Top 3.', 'All active users are currently on the Top 3 podium.')}
                        </div>
                    ) : (
                        <div className="space-y-2.5">
                            {restEntries.map((entry) => {
                                const barPercent = Math.max(4, Math.min(100, Math.round((entry.total_hits / maxHits) * 100)));

                                return (
                                    <div
                                        key={entry.id}
                                        className={`flex items-center justify-between gap-3 p-3 sm:px-4 sm:py-3.5 rounded-lg border transition-all ${
                                            entry.is_me
                                                ? 'border-lime-500/60 bg-lime-500/[0.06]'
                                                : 'border-neutral-200/80 dark:border-neutral-800/90 bg-neutral-50 dark:bg-neutral-950 hover:border-neutral-300 dark:hover:border-neutral-700'
                                        }`}
                                    >
                                        <div className="flex items-center gap-3 min-w-0 flex-1">
                                            <span
                                                className={`w-8 h-8 rounded-md flex items-center justify-center font-mono text-xs font-black flex-shrink-0 ${
                                                    entry.is_me
                                                        ? 'bg-lime-500 text-neutral-950'
                                                        : 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                }`}
                                            >
                                                #{entry.rank}
                                            </span>

                                            <AvatarCircle
                                                entry={entry}
                                                sizeClass="w-10 h-10"
                                                ringClass={entry.is_me ? 'border-lime-500' : 'border-neutral-300 dark:border-neutral-700'}
                                                textSizeClass="text-xs"
                                            />

                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <p className="text-xs sm:text-sm font-black text-neutral-900 dark:text-white truncate">
                                                        {entry.name}
                                                    </p>
                                                    <RoleTag role={entry.role} />
                                                    {entry.is_me && (
                                                        <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[8px] font-black uppercase flex-shrink-0">
                                                            {t('KAMU', 'YOU')}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="flex items-center gap-2 mt-1">
                                                    {entry.username && (
                                                        <span className="text-[10px] font-mono text-neutral-500 truncate max-w-[110px] sm:max-w-none">
                                                            @{entry.username}
                                                        </span>
                                                    )}
                                                    <div className="hidden sm:block flex-1 max-w-[160px] h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                                        <div
                                                            className={`h-full rounded-full ${entry.is_me ? 'bg-lime-500' : 'bg-emerald-400/80'}`}
                                                            style={{ width: `${barPercent}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
                                            <div className="text-right">
                                                <p className="text-xs sm:text-sm font-black italic text-lime-500 leading-none">
                                                    {entry.total_hits.toLocaleString()}
                                                    <span className="text-[10px] not-italic font-bold text-neutral-400 ml-1">OTP</span>
                                                </p>
                                                <p className="text-[9px] text-neutral-500 font-mono mt-0.5 hidden sm:block">
                                                    {entry.total_numbers.toLocaleString()} {t('nomor', 'nums')}
                                                </p>
                                            </div>
                                            <span className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-400 text-[10px] sm:text-xs font-black font-mono min-w-[54px] text-center">
                                                {entry.hit_rate.toFixed(1)}%
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            </div>

            {/* Sticky Bottom "Your Current Position" Bar */}
            {me && (
                <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+6.4rem)] lg:bottom-4 z-[150] px-3 sm:px-6 pointer-events-none">
                    <div className="max-w-4xl mx-auto pointer-events-auto rounded-xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-md border border-lime-500/50 shadow-[0_12px_40px_rgba(0,0,0,0.45)] p-3 sm:px-5 sm:py-3.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                            <div className="px-2.5 py-1.5 rounded-lg bg-lime-500 text-neutral-950 flex flex-col items-center justify-center leading-none flex-shrink-0">
                                <span className="text-[8px] font-black uppercase tracking-wider opacity-80">
                                    {t('POSISI', 'RANK')}
                                </span>
                                <span className="text-sm sm:text-base font-black italic mt-0.5">
                                    #{me.rank}
                                </span>
                            </div>

                            <AvatarCircle
                                entry={me}
                                sizeClass="w-10 h-10 sm:w-11 sm:h-11"
                                ringClass="border-lime-500"
                                textSizeClass="text-xs"
                            />

                            <div className="min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-[9px] font-black uppercase tracking-widest text-lime-500 flex-shrink-0">
                                        {t('Posisi Kamu Saat Ini', 'Your Current Position')}
                                    </span>
                                    <RoleTag role={me.role} />
                                </div>
                                <p className="text-xs sm:text-sm font-black text-neutral-900 dark:text-white truncate">
                                    {me.name}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
                            <div className="text-right">
                                <p className="text-[9px] font-bold uppercase tracking-wider text-neutral-400 hidden sm:block">
                                    {t('Total OTP', 'Total OTPs')}
                                </p>
                                <p className="text-xs sm:text-sm font-black italic text-lime-500 leading-none">
                                    {me.total_hits.toLocaleString()}
                                    <span className="text-[9px] sm:text-[10px] not-italic font-bold text-neutral-400 ml-1">OTP</span>
                                </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] sm:text-xs font-black font-mono">
                                {me.hit_rate.toFixed(1)}%
                            </span>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

LeaderboardIndex.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
