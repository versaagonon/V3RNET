import { useState, useEffect, useRef, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import ServiceLogo from '@/Components/ServiceLogo';
import CountryFlag from '@/Components/CountryFlag';
import { useLang } from '@/lib/i18n';
import {
 Activity,
 ArrowUpRight,
 Crown,
 Globe,
 Inbox,
 Medal,
 Radio,
 RefreshCw,
 Trophy,
 Zap,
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
 period: string;
 total_participants: number;
 entries: LeaderboardEntry[];
 me: LeaderboardEntry;
 generated_at: string;
}

interface ConsoleSnapshot {
 synced_at: string;
 stats: {
 total_active_routes: number;
 total_hits: number;
 live_events_count: number;
 rolling_events_count: number;
 unique_carriers: number;
 };
 top_apps: { name: string; hits: number }[];
 top_hit_ranges: {
 range: string;
 service: string;
 tag: string;
 hits: number;
 country: string;
 operator: string;
 iso?: string;
 }[];
 live_feed: {
 id: string;
 time_formatted: string;
 operator: string;
 country: string;
 iso?: string;
 service: string;
 number: string;
 range: string;
 otp: string;
 }[];
}

export default function Dashboard() {
 const { initialConsole, initialOtps, initialLeaderboard } = usePage().props as any;
 const { t } = useLang();
 const [snapshot, setSnapshot] = useState<ConsoleSnapshot>(initialConsole);
 const [otpCount, setOtpCount] = useState<number>(initialOtps?.otps?.length ?? 0);
 const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(initialLeaderboard ?? null);
 const [syncing, setSyncing] = useState(false);
 const [brokenAvatars, setBrokenAvatars] = useState<Record<number, boolean>>({});
 const inFlightRef = useRef(false);

 const refreshData = async () => {
 if (inFlightRef.current) return;
 inFlightRef.current = true;
 setSyncing(true);
 try {
 const [cRes, oRes, lRes] = await Promise.all([
 axios.get(route('v3rnet.api.console'), { timeout: 8000 }),
 axios.get(route('v3rnet.api.otps'), { timeout: 6000 }),
 axios.get(route('v3rnet.api.leaderboard'), { params: { limit: 5, period: 'all' }, timeout: 6000 }),
 ]);
 if (cRes.data?.stats) setSnapshot(cRes.data);
 if (Array.isArray(oRes.data?.otps)) setOtpCount(oRes.data.otps.length);
 if (lRes.data?.entries) setLeaderboard(lRes.data);
 } catch {
 // Silent retry on next interval
 } finally {
 inFlightRef.current = false;
 setSyncing(false);
 }
 };

 useEffect(() => {
 refreshData();
 const timer = setInterval(() => {
 if (typeof document === 'undefined' || document.visibilityState === 'visible') {
 refreshData();
 }
 }, 12000);
 return () => clearInterval(timer);
 }, []);

 const statCards = [
 { label: t('RUTE AKTIF', 'ACTIVE ROUTES'), value: snapshot?.stats?.total_active_routes ?? 0, sub: t('MATRIKS LIVE', 'LIVE MATRIX'), icon: Globe, accent: 'text-lime-500' },
 { label: t('TOTAL TRAFIK', 'GLOBAL HITS'), value: snapshot?.stats?.total_hits ?? 0, sub: t('JENDELA AKTIF', 'ACTIVE WINDOW'), icon: Zap, accent: 'text-emerald-400' },
 { label: t('OTP MASUK SAYA', 'MY LIVE OTPS'), value: otpCount, sub: t('KOTAK OTP', 'OTP INBOX'), icon: Inbox, accent: 'text-cyan-400' },
 { label: t('OPERATOR AKTIF', 'ACTIVE CARRIERS'), value: snapshot?.stats?.unique_carriers ?? 0, sub: t('JARINGAN', 'OPERATORS'), icon: Activity, accent: 'text-amber-400' },
 ];

 return (
  <>
   <Head title={t('Beranda', 'Dashboard')} />
   <div className="mb-6 sm:mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
    <div>
     <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">{t('PUSAT KENDALI V3RNET', 'V3RNET COMMAND CENTER')}</span>
     <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
      {t('RINGKASAN', 'SYSTEM')} <span className="text-lime-500">{t('SISTEM', 'DASHBOARD')}</span>
     </h2>
    </div>
    <button
     onClick={refreshData}
     disabled={syncing}
     className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-black uppercase tracking-wider hover:border-lime-500/50 transition-all"
    >
     <RefreshCw size={14} className={syncing ? 'animate-spin text-lime-500' : 'text-lime-500'} />
     {t('Sinkron', 'Synced')}: {snapshot?.synced_at || 'Live'}
    </button>
   </div>

 <div className="space-y-8">
 {/* Live KPI Cards */}
 <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
 {statCards.map((st, idx) => (
 <div
 key={idx}
 className="p-4 sm:p-6 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-lime-500/30 transition-all min-w-0"
 >
 <div className="flex items-center gap-2 sm:gap-2.5 mb-2 sm:mb-3 min-w-0">
 <st.icon className={`w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0 ${st.accent}`} />
 <span className="text-[11px] sm:text-sm font-black uppercase tracking-wider text-neutral-400 leading-none truncate">{st.sub}</span>
 </div>
 <p className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1 truncate">{st.label}</p>
 <p className="text-2xl sm:text-3xl font-black italic tracking-tighter truncate">{st.value.toLocaleString()}</p>
 </div>
 ))}
 </div>

 {/* Top 5 OTP Hit Rate Leaderboard Card */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-5 sm:p-6">
 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
 <div className="flex items-center gap-3">
 <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center flex-shrink-0">
 <Trophy size={18} className="text-amber-400" />
 </div>
 <div>
 <div className="flex items-center gap-2">
 <h3 className="text-base sm:text-lg font-black uppercase tracking-tight italic">
 {t('Leaderboard OTP', 'OTP Leaderboard')}
 </h3>
 <span className="px-2 py-0.5 rounded bg-lime-500/15 text-lime-500 text-[9px] font-black uppercase tracking-wider">
 TOP 5
 </span>
 </div>
 <p className="text-[11px] text-neutral-500 font-semibold">
 {t('Peringkat user dengan perolehan OTP tertinggi', 'Highest OTP hit performers across V3RNET')}
 </p>
 </div>
 </div>

 <Link
 href={route('leaderboard')}
 className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-widest transition-all shadow-sm active:scale-95 self-start sm:self-auto"
 >
 {t('Lihat Full Top 20', 'View Full Top 20')} <ArrowUpRight size={14} />
 </Link>
 </div>

 {(leaderboard?.entries || []).length === 0 ? (
 <div className="py-8 text-center text-xs text-neutral-500 font-semibold">
 {t('Belum ada data OTP pada leaderboard.', 'No leaderboard OTP data yet.')}
 </div>
 ) : (
 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
 {(leaderboard?.entries || []).slice(0, 5).map((entry) => {
 const isFirst = entry.rank === 1;
 const isSecond = entry.rank === 2;
 const isThird = entry.rank === 3;

 const rankBadgeStyle = isFirst
 ? 'bg-amber-400 text-neutral-950 border-amber-300 shadow-sm'
 : isSecond
 ? 'bg-slate-300 text-neutral-950 border-slate-200 shadow-sm'
 : isThird
 ? 'bg-orange-500 text-white border-orange-400 shadow-sm'
 : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700';

 const cardHighlight = entry.is_me
 ? 'border-lime-500/60 bg-lime-500/[0.04]'
 : isFirst
 ? 'border-amber-500/40 bg-amber-500/[0.03]'
 : 'border-neutral-200/80 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950';

 return (
 <div
 key={entry.id}
 className={`relative rounded-lg border p-3.5 transition-all flex lg:flex-col items-center lg:items-stretch justify-between gap-3 ${cardHighlight}`}
 >
 <div className="flex items-center gap-3 min-w-0 lg:w-full">
 <div className="relative flex-shrink-0">
 {entry.avatar_url && !brokenAvatars[entry.id] ? (
 <img
 src={entry.avatar_url}
 alt={entry.name}
 onError={() => setBrokenAvatars((prev) => ({ ...prev, [entry.id]: true }))}
 className={`w-10 h-10 rounded-full object-cover border-2 ${
 isFirst ? 'border-amber-400' : isSecond ? 'border-slate-300' : isThird ? 'border-orange-400' : 'border-neutral-300 dark:border-neutral-700'
 }`}
 />
 ) : (
 <div
 className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-xs uppercase border-2 bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 ${
 isFirst ? 'border-amber-400' : isSecond ? 'border-slate-300' : isThird ? 'border-orange-400' : 'border-neutral-300 dark:border-neutral-700'
 }`}
 >
 {(entry.name || 'U').slice(0, 2)}
 </div>
 )}
 <span className={`absolute -top-1.5 -left-1.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded-full border text-[9px] font-black ${rankBadgeStyle}`}>
 {isFirst ? <Crown size={10} /> : isSecond || isThird ? <Medal size={10} /> : `#${entry.rank}`}
 </span>
 </div>

 <div className="min-w-0 flex-1">
 <div className="flex items-center gap-1.5 min-w-0">
 <p className="text-xs font-black text-neutral-900 dark:text-white truncate">
 {entry.name}
 </p>
 {entry.is_me && (
 <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[8px] font-black uppercase flex-shrink-0">
 {t('KAMU', 'YOU')}
 </span>
 )}
 </div>
 <div className="flex items-center gap-1.5 mt-0.5">
 <span className="text-[10px] font-mono text-neutral-500 truncate">#{entry.rank}</span>
 {entry.role === 'vvip' && (
 <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-400 text-[8px] font-black uppercase">VVIP</span>
 )}
 {entry.role === 'admin' && (
 <span className="px-1.5 py-0.2 rounded bg-cyan-500/15 text-cyan-400 text-[8px] font-black uppercase">ADMIN</span>
 )}
 </div>
 </div>
 </div>

 <div className="flex lg:items-end justify-between gap-2 lg:pt-2.5 lg:border-t border-neutral-200/70 dark:border-neutral-800/80 flex-shrink-0">
 <div className="text-right lg:text-left">
 <p className="text-[9px] font-bold uppercase tracking-wider text-neutral-500 hidden lg:block">
 {t('Total Hit', 'Total Hits')}
 </p>
 <p className="text-sm font-black italic text-lime-500 leading-none">
 {entry.total_hits.toLocaleString()} <span className="text-[10px] not-italic font-bold text-neutral-400">OTP</span>
 </p>
 </div>
 <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px] font-black font-mono">
 {entry.hit_rate.toFixed(1)}%
 </span>
 </div>
 </div>
 );
 })}
 </div>
 )}

 {leaderboard?.me && leaderboard.me.rank > 5 && (
 <div className="mt-3 pt-3 border-t border-neutral-200/70 dark:border-neutral-800 flex items-center justify-between gap-3 text-xs">
 <div className="flex items-center gap-2 min-w-0">
 <span className="px-2 py-0.5 rounded bg-lime-500/15 text-lime-500 font-black text-[10px] uppercase">
 {t('Posisi Kamu', 'Your Rank')}: #{leaderboard.me.rank}
 </span>
 <span className="font-bold text-neutral-700 dark:text-neutral-300 truncate">
 {leaderboard.me.name}
 </span>
 </div>
 <div className="flex items-center gap-2 flex-shrink-0 font-mono text-[11px] font-black">
 <span className="text-lime-500">{leaderboard.me.total_hits.toLocaleString()} OTP</span>
 <span className="text-emerald-400">({leaderboard.me.hit_rate.toFixed(1)}%)</span>
 </div>
 </div>
 )}
 </div>

 {/* Two Column Live Overview */}
 <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
 {/* Top Hot Ranges */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 min-w-0">
 <div className="flex items-center justify-between mb-6">
 <div>
 <h3 className="text-lg font-black uppercase tracking-tight italic">{t('Range Teratas', 'Top Hit Ranges')}</h3>
 <p className="text-[11px] text-neutral-500 font-semibold">{t('Klik range untuk langsung ambil nomor', 'Click any range to request a number')}</p>
 </div>
 <Link
 href={route('ranges')}
 className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-lime-500 hover:underline"
 >
 {t('List Prefix', 'List Prefix')} <ArrowUpRight size={13} />
 </Link>
 </div>

 <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
 {(snapshot?.top_hit_ranges || []).slice(0, 10).map((r, i) => (
 <Link
 key={`${r.range}-${r.service}-${i}`}
 href={route('get-number', { range: r.range })}
 className="flex items-center justify-between p-3.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800/80 hover:border-lime-500/50 transition-all group"
 >
 <div className="flex items-center gap-3 min-w-0">
 <ServiceLogo service={r.service} size="sm" />
 <div className="min-w-0">
 <div className="flex items-center gap-2 flex-wrap">
 <span className="font-mono font-black text-sm text-neutral-900 dark:text-white group-hover:text-lime-400">
 {r.range}
 </span>
 <span className="px-2 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[9px] font-black uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
 {r.service}
 </span>
 {r.tag && r.tag !== 'General' && (
 <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[9px] font-bold">
 {r.tag}
 </span>
 )}
 </div>
 <p className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500 truncate mt-0.5">
 <CountryFlag iso={r.iso} country={r.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
 <span className="truncate">{r.country} • {r.operator}</span>
 </p>
 </div>
 </div>
 <span className="px-2.5 py-1 rounded bg-emerald-500/10 text-emerald-400 text-[11px] font-black flex-shrink-0">
 {r.hits} Hits
 </span>
 </Link>
 ))}
 </div>
 </div>

 {/* Latest Global OTP Stream */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 min-w-0">
 <div className="flex items-center justify-between mb-6">
 <div className="flex items-center gap-2">
 <Radio size={16} className="text-emerald-400 animate-pulse" />
 <div>
 <h3 className="text-lg font-black uppercase tracking-tight italic">{t('Arus OTP Global', 'Latest Global Stream')}</h3>
 <p className="text-[11px] text-neutral-500 font-semibold">{t('Streaming OTP global secara langsung', 'Real-time global OTP stream')}</p>
 </div>
 </div>
 <Link
 href={route('console')}
 className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-lime-500 hover:underline"
 >
 {t('Konsol Penuh', 'Full Console')} <ArrowUpRight size={13} />
 </Link>
 </div>

 <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
 {(snapshot?.live_feed || []).slice(0, 8).map((ev, i) => (
 <div
 key={`${ev.id}-${i}`}
 className="p-3.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800/80"
 >
 <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5 flex-wrap">
 <div className="flex items-center gap-2">
 <span className="font-mono text-neutral-400">{ev.time_formatted}</span>
 <span className="text-neutral-500">|</span>
 <span className="inline-flex items-center gap-1.5 font-bold text-cyan-400 uppercase">
 <CountryFlag iso={ev.iso} country={ev.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
 {ev.country}
 </span>
 <span className="text-neutral-500">({ev.operator})</span>
 </div>
 <span className="px-2 py-0.5 rounded bg-lime-500/15 text-lime-400 text-[9px] font-black uppercase">
 {ev.service}
 </span>
 </div>
 <div className="flex items-center justify-between gap-2 mb-1">
 <span className="font-mono text-xs font-bold text-neutral-700 dark:text-neutral-200">{ev.number}</span>
 <Link
 href={route('get-number', { range: ev.range })}
 className="font-mono text-[10px] font-black text-lime-500 hover:underline"
 >
 {ev.range} ➔
 </Link>
 </div>
 <p className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2">{ev.otp}</p>
 </div>
 ))}
 </div>
 </div>
 </div>
  </div>
  </>
 );
}

Dashboard.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
