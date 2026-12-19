import { useState, useEffect, useMemo, useRef, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import ServiceLogo from '@/Components/ServiceLogo';
import CountryFlag from '@/Components/CountryFlag';
import { useLang } from '@/lib/i18n';
import { useRealtimeStream } from '@/lib/useRealtimeStream';
import {
 Activity,
 ArrowUpRight,
 Check,
 Copy,
 Globe,
 Search,
 Sparkles,
 Zap,
} from 'lucide-react';

interface TopApp {
 name: string;
 hits: number;
}

interface CarrierDist {
 name: string;
 count: number;
 percent: number;
}

interface CountryDist {
 country: string;
 iso: string;
 hits: number;
 routes: number;
 percent: number;
}

interface TopHitRange {
 range: string;
 service: string;
 tag: string;
 hits: number;
 country: string;
 operator: string;
 iso?: string;
}

interface FeedEvent {
 id: string;
 number: string;
 range: string;
 otp: string;
 service: string;
 country: string;
 iso?: string;
 operator: string;
 time: number;
 time_formatted: string;
}

interface ConsolePayload {
 ok: boolean;
 synced_at: string;
 stats: {
 total_active_routes: number;
 total_hits: number;
 live_events_count: number;
 rolling_events_count: number;
 unique_carriers: number;
 unique_countries?: number;
 };
 top_apps: TopApp[];
 carrier_dist: CarrierDist[];
 country_dist?: CountryDist[];
 top_hit_ranges: TopHitRange[];
 live_feed: FeedEvent[];
}

const APP_COLORS = [
 'from-lime-400 to-emerald-500',
 'from-cyan-400 to-blue-500',
 'from-violet-400 to-purple-500',
 'from-amber-400 to-orange-500',
 'from-pink-400 to-rose-500',
 'from-teal-400 to-emerald-500',
 'from-indigo-400 to-blue-500',
 'from-yellow-400 to-amber-500',
];

const CARRIER_DOTS = [
 'bg-lime-400',
 'bg-cyan-400',
 'bg-amber-400',
 'bg-violet-400',
 'bg-rose-400',
 'bg-emerald-400',
 'bg-sky-400',
 'bg-orange-400',
];

export default function ConsoleIndex() {
 const { initialConsole } = usePage().props as any;
 const { t } = useLang();
 const [data, setData] = useState<ConsolePayload>(initialConsole);
 const [filterText, setFilterText] = useState<string>('');
 const [serviceFilter, setServiceFilter] = useState<string>('ALL');
 const [copiedKey, setCopiedKey] = useState<string>('');
 const inFlightRef = useRef<boolean>(false);

 const fetchLiveConsole = async (fresh = false) => {
 if (inFlightRef.current) return;
 inFlightRef.current = true;
 try {
 const resp = await axios.get(route('v3rnet.api.console', fresh ? { fresh: 1 } : {}), {
 timeout: 8000,
 });
 if (resp.data?.top_apps) {
 setData(resp.data);
 }
 } catch {
 // Retain existing feed if transient error
 } finally {
 inFlightRef.current = false;
 }
 };

 const realtime = useRealtimeStream<ConsolePayload>({
  channel: 'console',
  onMessage: (snap) => {
   if (snap?.top_apps) {
    setData(snap);
   }
  },
 });

 // Zero HTTP polling when realtime.js SSE stream is live; fallback polling ONLY if stream is offline
 useEffect(() => {
  if (realtime.status !== 'fallback') return;
  fetchLiveConsole(false);
  const tick = setInterval(() => {
   if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    fetchLiveConsole(false);
   }
  }, 8000);
  return () => clearInterval(tick);
 }, [realtime.status]);

 const handleCopy = (val: string, key: string) => {
 navigator.clipboard?.writeText(val);
 setCopiedKey(key);
 setTimeout(() => setCopiedKey(''), 1500);
 };

 const maxAppHits = useMemo(() => {
 const hits = (data?.top_apps || []).map((a) => a.hits);
 return Math.max(1, ...hits);
 }, [data]);

 const serviceQuickChips = useMemo(() => {
 const base = ['ALL', 'TELEGRAM', 'WHATSAPP', 'FACEBOOK', 'INSTAGRAM'];
 const dynamic = (data?.top_apps || []).map((a) => a.name);
 return Array.from(new Set([...base, ...dynamic])).slice(0, 9);
 }, [data]);

 const filteredFeed = useMemo(() => {
 const q = filterText.trim().toLowerCase();
 return (data?.live_feed || []).filter((ev) => {
 if (serviceFilter !== 'ALL' && ev.service.toUpperCase() !== serviceFilter) {
 return false;
 }
 if (!q) return true;
 return (
 ev.number.toLowerCase().includes(q) ||
 ev.range.toLowerCase().includes(q) ||
 ev.otp.toLowerCase().includes(q) ||
 ev.country.toLowerCase().includes(q) ||
 ev.operator.toLowerCase().includes(q) ||
 ev.service.toLowerCase().includes(q)
 );
 });
 }, [data, filterText, serviceFilter]);

 return (
  <>
   <Head title={t('Konsol Live', 'Live Console')} />
   <div className="mb-6 sm:mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
    <div>
     <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">
      {t('ALIRAN TELEMETRI GLOBAL V3RNET', 'V3RNET GLOBAL TELEMETRY STREAM')}
     </span>
     <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
      {t('KONSOL', 'LIVE')} <span className="text-lime-500">{t('LIVE', 'CONSOLE')}</span>
     </h2>
    </div>

    <div className="flex items-center">
     <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-xs font-black uppercase tracking-wider text-emerald-400">
      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
      {realtime.isLive ? t('Realtime Node', 'Realtime Node') : t('Langsung', 'Live')}
     </span>
    </div>
   </div>

 <div className="space-y-6 w-full max-w-full min-w-0">
 {/* 3-Column Live Analytics Row */}
 <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
 {/* 1. Top Apps (Live Horizontal Chart) */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 flex flex-col min-w-0">
 <div className="flex items-center justify-between mb-5">
 <div className="flex items-center gap-2.5">
 <Activity size={18} className="text-lime-500" />
 <h3 className="text-base font-black uppercase tracking-tight">{t('Aplikasi Teratas', 'Top Apps')}</h3>
 </div>
 </div>

 <div className="space-y-3 flex-1">
 {(data?.top_apps || []).length > 0 ? (
 data.top_apps.slice(0, 8).map((app, i) => {
 const pct = Math.max(4, Math.round((app.hits / maxAppHits) * 100));
 const grad = APP_COLORS[i % APP_COLORS.length];
 return (
 <div key={app.name} className="space-y-1">
 <div className="flex items-center justify-between text-xs">
 <button
 onClick={() => setServiceFilter(app.name)}
 className="font-black tracking-wide text-neutral-800 dark:text-neutral-200 hover:text-lime-400 transition-colors"
 >
 {app.name}
 </button>
 <span className="font-mono font-bold text-neutral-500 dark:text-neutral-400">
 {app.hits}
 </span>
 </div>
 <div className="w-full h-2.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
 <div
 className={`h-full rounded-full bg-gradient-to-r ${grad} transition-all duration-500`}
 style={{ width: `${pct}%` }}
 />
 </div>
 </div>
 );
 })
 ) : (
 <p className="text-xs text-neutral-500 py-8 text-center">{t('Memuat daftar aplikasi aktif...', 'Loading Top Apps...')}</p>
 )}
 </div>

 {/* Scale Axis */}
 <div className="mt-4 pt-3 border-t border-neutral-200 dark:border-neutral-800 flex justify-between text-[10px] font-mono text-neutral-500">
 <span>0</span>
 <span>{Math.round(maxAppHits * 0.25)}</span>
 <span>{Math.round(maxAppHits * 0.5)}</span>
 <span>{Math.round(maxAppHits * 0.75)}</span>
 <span>{maxAppHits}</span>
 </div>
 </div>

 {/* 2. Carrier Dist. & Top Hit-Rate Countries */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 flex flex-col min-w-0">
 <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
 <div className="flex items-center gap-2.5">
 <Globe size={18} className="text-cyan-400" />
 <h3 className="text-base font-black uppercase tracking-tight">{t('Operator & Negara Teratas', 'Carrier Dist. & Countries')}</h3>
 </div>
 <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400">
 {data?.stats?.unique_carriers ?? 0} {t('Op', 'Carriers')} • {data?.stats?.unique_countries ?? (data?.country_dist?.length || 0)} {t('Negara', 'Countries')}
 </span>
 </div>

 <div className="space-y-4 flex-1 max-h-[340px] overflow-y-auto pr-1">
 {/* Top Hit-Rate Countries with Flags */}
 {(data?.country_dist || []).length > 0 && (
 <div className="space-y-2">
 <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-lime-500">
 <span>{t('Negara Hit Rate Tertinggi', 'Top Hit-Rate Countries')}</span>
 <span>{t('Hit / Rate', 'Hits / Rate')}</span>
 </div>
 <div className="space-y-2">
 {(data.country_dist || []).slice(0, 6).map((cn, idx) => (
 <div
 key={`${cn.country}-${idx}`}
 className="p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800/80 hover:border-lime-500/40 transition-colors"
 >
 <div className="flex items-center justify-between gap-2">
 <div className="flex items-center gap-2 min-w-0">
 <span className="text-[10px] font-mono font-black text-neutral-400 w-4">#{idx + 1}</span>
 <CountryFlag iso={cn.iso} country={cn.country} />
 <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 truncate">
 {cn.country}
 </span>
 </div>
 <div className="flex items-center gap-2 flex-shrink-0">
 <span className="text-[11px] font-mono font-black text-emerald-400">
 {cn.hits} Hits
 </span>
 <span className="px-2 py-0.5 rounded-md bg-lime-500/15 text-[10px] font-mono font-bold text-lime-500">
 {cn.percent}%
 </span>
 </div>
 </div>
 <div className="mt-1.5 w-full h-1.5 rounded-full bg-neutral-200/70 dark:bg-neutral-800 overflow-hidden">
 <div
 className="h-full rounded-full bg-gradient-to-r from-lime-400 to-emerald-500 transition-all duration-500"
 style={{ width: `${Math.max(4, Math.min(100, cn.percent))}%` }}
 />
 </div>
 </div>
 ))}
 </div>
 </div>
 )}

 {/* Carrier Distribution */}
 <div className="space-y-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-800/70">
 <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-cyan-400">
 <span>{t('Sebaran Operator', 'Carrier Dist.')}</span>
 <span>{data?.stats?.unique_carriers ?? 0} {t('Operator', 'Carriers')}</span>
 </div>
 {(data?.carrier_dist || []).length > 0 ? (
 data.carrier_dist.map((c, i) => (
 <div
 key={c.name}
 className="flex items-center justify-between p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/60 dark:border-neutral-800/80"
 >
 <div className="flex items-center gap-2.5 min-w-0">
 <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${CARRIER_DOTS[i % CARRIER_DOTS.length]}`} />
 <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 truncate">
 {c.name}
 </span>
 </div>
 <div className="flex items-center gap-2 flex-shrink-0">
 <span className="text-xs font-mono font-black text-neutral-600 dark:text-neutral-300">
 {c.count}
 </span>
 <span className="px-2 py-0.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-[10px] font-mono font-bold text-cyan-400">
 {c.percent}%
 </span>
 </div>
 </div>
 ))
 ) : (
 <p className="text-xs text-neutral-500 py-6 text-center">{t('Menunggu data operator masuk...', 'Waiting for live carrier stream...')}</p>
 )}
 </div>
 </div>
 </div>

 {/* 3. Top Hit Ranges (Last 30m) */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 flex flex-col min-w-0">
 <div className="flex items-center justify-between mb-5">
 <div className="flex items-center gap-2.5">
 <Zap size={18} className="text-amber-400" />
 <h3 className="text-base font-black uppercase tracking-tight">{t('Range Teratas', 'Top Hit Ranges')}</h3>
 </div>
 <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[10px] font-black uppercase text-amber-400">
 {t('30m Terakhir', 'Last 30m')}
 </span>
 </div>

 <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1 flex-1">
 {(data?.top_hit_ranges || []).map((r, i) => (
 <div
 key={`${r.range}-${r.service}-${r.tag}-${i}`}
 className="flex items-center justify-between p-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/60 dark:border-neutral-800/80 hover:border-lime-500/40 transition-all"
 >
 <div className="flex items-center gap-2.5 min-w-0">
 <ServiceLogo service={r.service} size="sm" />
 <div className="min-w-0">
 <div className="flex items-center gap-2 flex-wrap">
 <span className="font-mono font-black text-xs text-neutral-900 dark:text-white">
 {r.range}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-lime-500/15 text-lime-500 text-[9px] font-black uppercase">
 {r.service}
 </span>
 {r.tag && r.tag !== 'General' && (
 <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400 text-[9px] font-bold">
 {r.tag}
 </span>
 )}
 </div>
 <p className="inline-flex items-center gap-1.5 text-[10px] text-neutral-500 truncate mt-0.5">
 <CountryFlag iso={r.iso} country={r.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
 <span className="truncate">{r.country} • {r.operator}</span>
 </p>
 </div>
 </div>

 <div className="flex items-center gap-2 flex-shrink-0 ml-2">
 <span className="text-[11px] font-black text-emerald-400">{r.hits} Hits</span>
 <button
 onClick={() => handleCopy(r.range, `top-${i}`)}
 className="p-1.5 rounded-lg bg-neutral-200/70 dark:bg-neutral-800 hover:text-lime-400 transition-colors"
 title="Copy Range"
 >
 {copiedKey === `top-${i}` ? <Check size={12} className="text-lime-400" /> : <Copy size={12} />}
 </button>
 <Link
 href={route('get-number', { range: r.range })}
 className="p-1.5 rounded-lg bg-lime-500/15 text-lime-400 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
 title="Provision This Range"
 >
 <ArrowUpRight size={12} />
 </Link>
 </div>
 </div>
 ))}
 </div>
 </div>
 </div>

 {/* Live Feed Section */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 min-w-0">
 <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
 <div className="relative flex-1 max-w-xl">
 <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
 <input
 type="text"
 value={filterText}
 onChange={(e) => setFilterText(e.target.value)}
 placeholder={t('Cari nomor, negara, atau kode OTP...', 'Filter by number, country, or code...')}
 className="w-full pl-11 pr-4 py-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-semibold focus:ring-2 focus:ring-lime-500 outline-none"
 />
 </div>

 <div className="flex flex-wrap items-center gap-2">
 {serviceQuickChips.map((chip) => (
 <button
 key={chip}
 onClick={() => setServiceFilter(chip)}
 className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
 serviceFilter === chip
 ? 'bg-lime-500 text-neutral-950'
 : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-300 hover:text-lime-400'
 }`}
 >
 {chip}
 </button>
 ))}
 </div>
 </div>

 <div className="space-y-3">
 {filteredFeed.length > 0 ? (
 filteredFeed.map((ev, idx) => (
 <div
 key={`${ev.id}-${idx}`}
 className="p-4 sm:p-5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 hover:border-lime-500/40 transition-all"
 >
 {/* Top Meta Row matching V3RNET Console layout */}
 <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
 <div className="flex flex-wrap items-center gap-2 text-xs">
 <span className="font-mono font-bold text-neutral-400">{ev.time_formatted}</span>
 <span className="font-bold text-neutral-800 dark:text-neutral-200">{ev.operator}</span>
 <span className="text-neutral-500">|</span>
 <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/25 text-[10px] font-black uppercase text-cyan-400">
 <CountryFlag iso={ev.iso} country={ev.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
 {ev.country}
 </span>
 <span className="px-2.5 py-0.5 rounded-full bg-lime-500/15 border border-lime-500/30 text-[10px] font-black uppercase text-lime-400">
 {ev.service}
 </span>
 </div>

 <div className="flex items-center gap-2">
 <span className="font-mono text-xs font-black text-neutral-800 dark:text-white">
 {ev.number}
 </span>
 <Link
 href={route('get-number', { range: ev.range })}
 className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] font-black text-amber-400 hover:bg-amber-500 hover:text-neutral-950 transition-colors"
 title="Get Number with this Range"
 >
 {ev.range}
 <Sparkles size={10} />
 </Link>
 </div>
 </div>

 {/* OTP Payload Row */}
 <div className="flex items-start justify-between gap-3 pt-2 border-t border-neutral-200/60 dark:border-neutral-800/70">
 <p className="text-xs sm:text-sm font-mono text-neutral-700 dark:text-neutral-300 break-all">
 <span className="text-lime-500 font-black mr-2">➜</span>
 {ev.otp}
 </p>
 <button
 onClick={() => handleCopy(ev.range, `feed-${idx}`)}
 className="p-1.5 rounded-lg bg-neutral-200/70 dark:bg-neutral-800 text-neutral-400 hover:text-lime-400 flex-shrink-0"
 title="Copy Range"
 >
 {copiedKey === `feed-${idx}` ? <Check size={13} className="text-lime-400" /> : <Copy size={13} />}
 </button>
 </div>
 </div>
 ))
 ) : (
 <div className="py-12 text-center text-sm text-neutral-500">
 {t('Tidak ada data OTP yang cocok dengan pencarian saat ini.', 'No live events match your current filter.')}
 </div>
 )}
 </div>
 </div>
  </div>
  </>
 );
}

ConsoleIndex.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
