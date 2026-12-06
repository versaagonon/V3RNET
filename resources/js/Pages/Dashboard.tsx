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
 Globe,
 Inbox,
 Radio,
 RefreshCw,
 Zap,
} from 'lucide-react';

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
 const { initialConsole, initialOtps } = usePage().props as any;
 const { t } = useLang();
 const [snapshot, setSnapshot] = useState<ConsoleSnapshot>(initialConsole);
 const [otpCount, setOtpCount] = useState<number>(initialOtps?.otps?.length ?? 0);
 const [syncing, setSyncing] = useState(false);
 const inFlightRef = useRef(false);

 const refreshData = async () => {
 if (inFlightRef.current) return;
 inFlightRef.current = true;
 setSyncing(true);
 try {
 const [cRes, oRes] = await Promise.all([
 axios.get(route('v3rnet.api.console'), { timeout: 8000 }),
 axios.get(route('v3rnet.api.otps'), { timeout: 6000 }),
 ]);
 if (cRes.data?.stats) setSnapshot(cRes.data);
 if (Array.isArray(oRes.data?.otps)) setOtpCount(oRes.data.otps.length);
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

 {/* Two Column Live Overview */}
 <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
 {/* Top Hot Ranges */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8">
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
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8">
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
