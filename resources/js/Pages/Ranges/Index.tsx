import { useState, useMemo, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import ServiceLogo from '@/Components/ServiceLogo';
import CountryFlag from '@/Components/CountryFlag';
import StyledSelect from '@/Components/StyledSelect';
import { useLang } from '@/lib/i18n';
import {
 ArrowUpRight,
 Check,
 Copy,
 Globe,
 RefreshCw,
 Search,
 Zap,
} from 'lucide-react';

 interface MasterRangeItem {
 id: string;
 initial: string;
 service: string;
 country: string;
 operator: string;
 range: string;
 tag: string;
 hits: number;
 source: string;
 win_rate?: number | null;
 avg_otp_seconds?: number | null;
 perf_samples?: number;
}

export default function RangesIndex() {
 const { initialDirectory } = usePage().props as any;
 const { t } = useLang();
 const [ranges, setRanges] = useState<MasterRangeItem[]>(initialDirectory?.ranges || []);
 const [syncedAt, setSyncedAt] = useState<string>(initialDirectory?.synced_at || 'Live');
 const [loading, setLoading] = useState<boolean>(false);
 const [search, setSearch] = useState<string>('');
 const [selectedService, setSelectedService] = useState<string>('ALL');
 const [sortBy, setSortBy] = useState<'hits' | 'service' | 'prefix'>('hits');
 const [copiedId, setCopiedId] = useState<string>('');

 const refreshDirectory = async () => {
 setLoading(true);
 try {
 const resp = await axios.get(route('v3rnet.api.ranges', { fresh: 1 }), { timeout: 8000 });
 if (Array.isArray(resp.data?.ranges)) {
 setRanges(resp.data.ranges);
 setSyncedAt(resp.data.synced_at || 'Live');
 }
 } catch {
 // Keep current directory on transient failure
 } finally {
 setLoading(false);
 }
 };

 const handleCopy = (val: string, id: string) => {
 navigator.clipboard?.writeText(val);
 setCopiedId(id);
 setTimeout(() => setCopiedId(''), 1500);
 };

 const uniqueRanges = useMemo(() => {
 const seen = new Set<string>();
 const out: MasterRangeItem[] = [];
 ranges.forEach((r) => {
 const k = `${r.service.trim().toUpperCase()}|${r.range.trim().toUpperCase()}|${(r.tag || 'General').trim().toUpperCase()}`;
 if (seen.has(k)) return;
 seen.add(k);
 out.push(r);
 });
 return out;
 }, [ranges]);

 const serviceChips = useMemo(() => {
 const counts = new Map<string, number>();
 uniqueRanges.forEach((r) => {
 const key = r.service.trim().toUpperCase();
 if (!key) return;
 counts.set(key, (counts.get(key) || 0) + 1);
 });
 const sorted = Array.from(counts.entries())
 .sort((a, b) => {
 if (a[0] === 'TELEGRAM' && b[0] !== 'TELEGRAM') return -1;
 if (b[0] === 'TELEGRAM' && a[0] !== 'TELEGRAM') return 1;
 return b[1] - a[1];
 })
 .map(([name]) => name);
 return ['ALL', ...sorted];
 }, [uniqueRanges]);

 const filtered = useMemo(() => {
 const activeChip = selectedService.trim().toUpperCase();
 const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);

 const items = uniqueRanges.filter((r) => {
 if (activeChip !== 'ALL' && r.service.trim().toUpperCase() !== activeChip) {
 return false;
 }
 if (tokens.length === 0) return true;

 const svc = r.service.trim().toLowerCase();
 const country = r.country.trim().toLowerCase();
 const op = r.operator.trim().toLowerCase();
 const rangeDigits = r.range.replace(/[^0-9]/g, '');
 const rangeRaw = r.range.trim().toLowerCase();

 return tokens.every((tok) => {
 // Numeric / country code / prefix query: strictly match from the START of range digits
 if (/^\+?\d+x*$/i.test(tok)) {
 const cleanDigits = tok.replace(/^\+/, '').replace(/x+$/gi, '');
 if (!cleanDigits) return true;
 return rangeDigits.startsWith(cleanDigits) || rangeRaw.startsWith(tok.replace(/^\+/, ''));
 }
 // Text query: strictly match service, country, or operator
 return svc.includes(tok) || country.includes(tok) || op.includes(tok);
 });
 });

 return [...items].sort((a, b) => {
 if (sortBy === 'service') return a.service.localeCompare(b.service);
 if (sortBy === 'prefix') return a.range.localeCompare(b.range);
 return b.hits - a.hits;
 });
 }, [uniqueRanges, search, selectedService, sortBy]);

 return (
  <>
   <Head title={t('List Prefix', 'List Prefix')} />
   <div className="mb-6 sm:mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
    <div>
     <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">
      {t('DIREKTORI JARINGAN GLOBAL REAL-TIME', 'ZERO-LATENCY GLOBAL NETWORK DIRECTORY')}
     </span>
     <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
      {t('LIST', 'LIST')} <span className="text-lime-500">{t('PREFIX', 'PREFIX')}</span>
     </h2>
    </div>

    <div className="flex flex-wrap items-center gap-2.5">
     <span className="px-3.5 py-2 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-bold text-neutral-500 dark:text-neutral-300">
      {t('Menampilkan', 'Showing')} <span className="text-lime-500 font-black">{filtered.length}</span> {t('hasil', 'results')}
     </span>
     <button
      onClick={refreshDirectory}
      disabled={loading}
      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase transition-all"
     >
      <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
      {t('Perbarui Data', 'Refresh Live')} ({syncedAt})
     </button>
    </div>
   </div>

 <div className="space-y-6 w-full max-w-full min-w-0">
 {/* Filter & Controls */}
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 sm:p-5 space-y-4">
 <div className="flex flex-col md:flex-row gap-3">
 <div className="relative flex-1">
 <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
 <input
 type="text"
 value={search}
 onChange={(e) => {
 const val = e.target.value;
 setSearch(val);
 if (val.trim() && selectedService !== 'ALL') {
 const upper = val.trim().toUpperCase();
 if (serviceChips.some((c) => c !== 'ALL' && c.includes(upper))) {
 setSelectedService('ALL');
 }
 }
 }}
 placeholder={t('Cari Aplikasi, Negara, atau Prefix...', 'Service, Country, or Prefix...')}
 className="w-full pl-11 pr-4 py-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-sm font-medium focus:ring-2 focus:ring-lime-500 outline-none"
 />
 </div>

 <StyledSelect
  value={sortBy}
  onChange={(val) => setSortBy(val as 'hits' | 'service' | 'prefix')}
  align="right"
  className="w-full sm:w-auto"
  buttonClassName="!py-3"
  options={[
   { value: 'hits', label: t('Urutkan: Hit Terbanyak', 'Sort: Most Hits') },
   { value: 'service', label: t('Urutkan: Aplikasi (A–Z)', 'Sort: Service (A–Z)') },
   { value: 'prefix', label: t('Urutkan: Prefix', 'Sort: Prefix') },
  ]}
 />
 </div>

 <div className="flex flex-wrap gap-2">
 {serviceChips.map((chip) => (
 <button
 key={chip}
 onClick={() => setSelectedService(chip)}
 className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
 selectedService === chip
 ? 'bg-lime-500 text-neutral-950'
 : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-300 hover:text-lime-400'
 }`}
 >
 {chip}
 </button>
 ))}
 </div>
 </div>

 {/* Directory Cards */}
 {filtered.length > 0 ? (
 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
 {filtered.map((item) => (
 <div
 key={`${item.service}-${item.range}-${item.tag}`}
 className="p-3.5 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-lime-500/45 transition-all flex flex-col justify-between gap-3.5 sm:gap-4 group min-w-0"
 >
 <div className="flex items-start justify-between gap-3">
 <div className="flex items-center gap-3.5 min-w-0">
 <ServiceLogo service={item.service} size="md" />
 <div className="min-w-0">
 <h3 className="text-sm font-black text-neutral-900 dark:text-white truncate">
 {item.service}
 </h3>
 <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 dark:text-neutral-400 truncate">
 <CountryFlag country={item.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
 <span className="truncate">{item.country}</span>
 </div>
 <p className="text-[11px] font-bold text-neutral-400 truncate">{item.operator}</p>
 {typeof item.win_rate === 'number' && (
 <div className="mt-1 flex flex-wrap items-center gap-1">
 <span
 className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black ${
 item.win_rate >= 60
 ? 'bg-emerald-500/15 text-emerald-400'
 : item.win_rate >= 35
 ? 'bg-amber-500/15 text-amber-400'
 : 'bg-red-500/15 text-red-400'
 }`}
 >
 Win: {item.win_rate}%
 </span>
 {typeof item.avg_otp_seconds === 'number' && (
 <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-mono font-black">
 Avg: {item.avg_otp_seconds}s
 </span>
 )}
 </div>
 )}
 </div>
 </div>

 <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-black flex-shrink-0">
 <Zap size={10} />
 {item.hits}
 </span>
 </div>

 <div className="pt-3 border-t border-neutral-200/70 dark:border-neutral-800 flex items-center justify-between gap-2">
 <div>
 <span className="block text-[9px] font-black uppercase tracking-widest text-neutral-400">
 {item.tag || 'General'}
 </span>
 <span className="font-mono text-base font-black text-lime-500 tracking-tight">
 {item.range}
 </span>
 </div>

 <div className="flex items-center gap-1.5">
 <button
 onClick={() => handleCopy(item.range, item.id)}
 className="p-2 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 transition-colors"
 title="Copy Range"
 >
 {copiedId === item.id ? (
 <Check size={14} className="text-lime-400" />
 ) : (
 <Copy size={14} />
 )}
 </button>
 <Link
 href={route('get-number', { range: item.range })}
 className="inline-flex items-center gap-1 px-3 py-2 rounded-md bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-wider transition-colors"
 >
 {t('Pakai', 'Use')} <ArrowUpRight size={12} />
 </Link>
 </div>
 </div>
 </div>
 ))}
 </div>
 ) : (
 <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 py-16 text-center">
 <p className="text-sm font-bold text-neutral-500">
 {t(
 `Tidak ada range yang cocok dengan pencarian "${search}".`,
 `No ranges matched "${search}".`
 )}
 </p>
 </div>
 )}
  </div>
  </>
 );
}

RangesIndex.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
