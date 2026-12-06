import { Fragment, useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import ServiceLogo from '@/Components/ServiceLogo';
import CountryFlag from '@/Components/CountryFlag';
import StyledSelect from '@/Components/StyledSelect';
import StyledDatePicker from '@/Components/StyledDatePicker';
import { useLang } from '@/lib/i18n';
import {
 ArrowUpRight,
 Calendar,
 Check,
 ChevronDown,
 ChevronUp,
 Clock,
 Copy,
 Database,
 Download,
 Hash,
 Layers,
 PhoneCall,
 Radar,
 RefreshCw,
 Search,
 Sparkles,
 Zap,
} from 'lucide-react';

interface NestedCapturedNumber {
 id: number;
 raw_number: string;
 leading_digits: string;
 clean_digits: string;
 extra_digits: number;
 is_full_number: boolean;
 hits_count: number;
 otp_code: string | null;
 otp_preview: string | null;
 first_time: string;
 last_time: string;
 is_new: boolean;
}

interface TrackerEntry {
 id: number;
 tracked_date: string;
 service: string;
 prefix_range: string;
 digits_prefix: string;
 copy_prefix: string;
 country: string;
 iso: string;
 operator: string;
 tag: string;
 source: 'active-ranges' | 'global-broadcast' | 'both' | string;
 api_hits: number;
 broadcast_hits: number;
 total_hits: number;
 captured_numbers_count: number;
 full_numbers_count: number;
 sample_number: string | null;
 sample_otp: string | null;
 sample_otp_code: string | null;
 is_currently_active: boolean;
 is_new: boolean;
 is_recent_hit: boolean;
 first_detected_at: string;
 last_detected_at: string;
 first_time_wib: string;
 last_time_wib: string;
 duration_label: string;
 numbers: NestedCapturedNumber[];
}

interface CapturedNumberRow {
 id: number;
 entry_id: number;
 service: string;
 prefix_range: string;
 raw_number: string;
 leading_digits: string;
 clean_digits: string;
 sub_range: string;
 extra_digits: number;
 is_full_number: boolean;
 country: string;
 iso: string;
 operator: string;
 otp_code: string | null;
 otp_preview: string | null;
 hits_count: number;
 first_detected_at: string;
 last_detected_at: string;
 first_time_wib: string;
 last_time_wib: string;
 is_new: boolean;
}

interface AvailableDate {
 date: string;
 label: string;
 prefixes_count: number;
 numbers_count: number;
 total_hits: number;
 is_today: boolean;
}

interface ServiceBreakdownItem {
 service: string;
 prefixes_count: number;
 numbers_count: number;
 total_hits: number;
 copy_prefixes: string;
}

interface TopCountryItem {
 country: string;
 iso: string;
 prefixes_count: number;
 numbers_count: number;
 total_hits: number;
 percent: number;
}

interface TrackerSnapshot {
 ok: boolean;
 selected_date: string;
 today_wib: string;
 now_wib: string;
 available_dates: AvailableDate[];
 engine: {
  standby_interval_sec: number;
  last_synced_at: string | null;
  last_synced_wib: string;
  seconds_since_sync: number;
  next_sync_in_sec: number;
  cycle_count: number;
  last_duration_ms: number;
  active_ranges_ok: boolean;
  global_broadcast_ok: boolean;
  last_new_prefixes: number;
  last_new_numbers: number;
  last_trigger: string;
  last_message: string;
 };
 summary: {
  total_prefixes: number;
  active_now_prefixes: number;
  new_last_5m: number;
  total_hits: number;
  total_broadcast_hits: number;
  captured_numbers_count: number;
  full_numbers_count: number;
  extended_numbers_count: number;
  unique_services: number;
  unique_countries: number;
  first_activity_wib: string;
  last_activity_wib: string;
 };
 service_breakdown: ServiceBreakdownItem[];
 top_countries: TopCountryItem[];
 entries: TrackerEntry[];
 captured_numbers: CapturedNumberRow[];
}

type SortOption = 'last_active' | 'hits' | 'first_seen' | 'numbers' | 'prefix';
type StatusFilter = 'ALL' | 'ACTIVE' | 'WITH_NUMBERS' | 'NEW_5M';
type NumberKindFilter = 'ALL' | 'FULL' | 'EXTENDED';
type PrefixMode = 'ALL' | 'REPEAT';

interface RepeatInfo {
 isRepeat: boolean;
 candidates: string[];
}

function analyzeRepeatPrefix(digitsPrefix: string, prefixRange?: string): RepeatInfo {
 const clean = (digitsPrefix || '').replace(/\D/g, '');
 if (clean.length < 4) {
  return { isRepeat: false, candidates: [] };
 }

 const uniqueCount = new Set(clean.split('')).size;
 if (uniqueCount > 4) {
  return { isRepeat: false, candidates: [] };
 }

 const tail4 = clean.slice(-4);
 const lastChar = clean[clean.length - 1];
 const pairMatch = tail4.match(/(\d)\1/);
 const lastCharCount = clean.split('').filter((ch) => ch === lastChar).length;

 // Repeat if tail4 contains adjacent repeated digits (e.g. 555, 777, 773, 993)
 // OR the final digit repeats in the prefix (e.g. 225015 -> 5 appears twice)
 const hasAdjacentPair = Boolean(pairMatch);
 const hasTailEcho = lastCharCount >= 2 && clean.slice(2).includes(lastChar) && lastChar !== clean[0];

 if (!hasAdjacentPair && !hasTailEcho) {
  return { isRepeat: false, candidates: [] };
 }

 const xCount = (prefixRange || '').match(/x/gi)?.length ?? 0;
 const targetLen = Math.max(11, clean.length + xCount);
 const fillLen = Math.max(3, targetLen - clean.length);

 const repeatDigits: string[] = [];
 if (pairMatch) {
  repeatDigits.push(pairMatch[1]);
 }
 if (!repeatDigits.includes(lastChar)) {
  repeatDigits.push(lastChar);
 }

 const candidates = repeatDigits.slice(0, 2).map((d) => `${clean}${d.repeat(fillLen)}`);
 return { isRepeat: true, candidates };
}

export default function PrefixTrackerIndex() {
 const { initialTracker } = usePage().props as unknown as { initialTracker: TrackerSnapshot };
 const { t } = useLang();

 const [snapshot, setSnapshot] = useState<TrackerSnapshot>(initialTracker);
 const [selectedDate, setSelectedDate] = useState<string>(initialTracker.selected_date);
 const [selectedService, setSelectedService] = useState<string>('ALL');
 const [prefixMode, setPrefixMode] = useState<PrefixMode>('ALL');
 const [hitratePlatform, setHitratePlatform] = useState<string>('ALL');
 const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
 const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
 const numberKind = 'ALL' as NumberKindFilter;
 const [search, setSearch] = useState<string>('');
 const [sortBy, setSortBy] = useState<SortOption>('last_active');
 const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
 const [copiedKey, setCopiedKey] = useState<string>('');
 const [syncingManual, setSyncingManual] = useState<boolean>(false);
 const [syncBanner, setSyncBanner] = useState<string>('');
 const [countdownSec, setCountdownSec] = useState<number>(initialTracker.engine.next_sync_in_sec || 30);

 const inFlightRef = useRef<boolean>(false);
 const selectedDateRef = useRef<string>(selectedDate);
 selectedDateRef.current = selectedDate;

 const handleCopy = (value: string, key: string) => {
  if (!value) return;
  navigator.clipboard?.writeText(value);
  setCopiedKey(key);
  setTimeout(() => {
   setCopiedKey((prev) => (prev === key ? '' : prev));
  }, 1600);
 };

 const toggleExpand = (entryId: number) => {
  setExpandedIds((prev) => ({ ...prev, [entryId]: !prev[entryId] }));
 };

 const fetchSnapshot = async (targetDate?: string) => {
  if (inFlightRef.current) return;
  inFlightRef.current = true;
  const dateParam = targetDate ?? selectedDateRef.current;
  try {
   const resp = await axios.get<TrackerSnapshot>(
    route('v3rnet.api.prefix-tracker', { date: dateParam }),
    { timeout: 8000 }
   );
   if (resp.data?.ok) {
    setSnapshot(resp.data);
    setCountdownSec(resp.data.engine.next_sync_in_sec);
   }
  } catch {
   // Preserve current data on transient timeout
  } finally {
   inFlightRef.current = false;
  }
 };

 const triggerManualSync = async () => {
  if (syncingManual) return;
  setSyncingManual(true);
  try {
   const resp = await axios.post(
    route('v3rnet.api.prefix-tracker.sync'),
    { date: selectedDate },
    { timeout: 10000 }
   );
   if (resp.data?.snapshot?.ok) {
    setSnapshot(resp.data.snapshot);
    setCountdownSec(resp.data.snapshot.engine.next_sync_in_sec);
   }
   const syncMeta = resp.data?.sync;
   if (syncMeta?.synced) {
    setSyncBanner(
     t(
      `Siklus #${syncMeta.cycle_count} selesai (${syncMeta.duration_ms}ms) • +${syncMeta.new_prefixes} Prefix • +${syncMeta.new_numbers} Nomor`,
      `Cycle #${syncMeta.cycle_count} synced (${syncMeta.duration_ms}ms) • +${syncMeta.new_prefixes} Prefixes • +${syncMeta.new_numbers} Numbers`
     )
    );
    setTimeout(() => setSyncBanner(''), 4500);
   }
  } catch {
   // Ignore transient network errors
  } finally {
   setSyncingManual(false);
  }
 };

 const handleDateChange = (newDate: string) => {
  if (!newDate) return;
  setSelectedDate(newDate);
  selectedDateRef.current = newDate;
  fetchSnapshot(newDate);
 };

 // Immediate first sync if engine has never synced yet, plus 3-second real-time polling
 useEffect(() => {
  if (!initialTracker.engine.last_synced_at) {
   fetchSnapshot(selectedDateRef.current);
  }

  const pollTimer = setInterval(() => {
   if (document.visibilityState === 'visible') {
    fetchSnapshot(selectedDateRef.current);
   }
  }, 3000);

  return () => clearInterval(pollTimer);
 }, []);

 // Smooth 1-second standby countdown ticker
 useEffect(() => {
  const secTimer = setInterval(() => {
   setCountdownSec((prev) => {
    if (prev <= 1) {
     if (document.visibilityState === 'visible') {
      fetchSnapshot(selectedDateRef.current);
     }
     return 30;
    }
    return prev - 1;
   });
  }, 1000);

  return () => clearInterval(secTimer);
 }, []);

 const repeatInfoById = useMemo(() => {
  const map = new Map<number, RepeatInfo>();
  snapshot.entries.forEach((e) => {
   map.set(e.id, analyzeRepeatPrefix(e.digits_prefix, e.prefix_range));
  });
  return map;
 }, [snapshot.entries]);

 const repeatPrefixesCount = useMemo(() => {
  let count = 0;
  repeatInfoById.forEach((info) => {
   if (info.isRepeat) count++;
  });
  return count;
 }, [repeatInfoById]);

 const filteredEntries = useMemo(() => {
  const svcUpper = selectedService.trim().toUpperCase();
  const countryUpper = selectedCountry.trim().toUpperCase();
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const list = snapshot.entries.filter((e) => {
   if (prefixMode === 'REPEAT' && !repeatInfoById.get(e.id)?.isRepeat) return false;
   if (svcUpper !== 'ALL' && e.service !== svcUpper) return false;
   if (countryUpper !== 'ALL' && e.country.toUpperCase() !== countryUpper) return false;
   if (statusFilter === 'ACTIVE' && !e.is_currently_active) return false;
   if (statusFilter === 'WITH_NUMBERS' && e.captured_numbers_count === 0) return false;
   if (statusFilter === 'NEW_5M' && !e.is_new) return false;

   if (tokens.length === 0) return true;

   const haySvc = e.service.toLowerCase();
   const hayCountry = e.country.toLowerCase();
   const hayOp = e.operator.toLowerCase();
   const hayRange = e.prefix_range.toLowerCase();
   const hayDigits = e.digits_prefix;
   const haySample = (e.sample_number || '').toLowerCase();
   const hayOtp = (e.sample_otp_code || '').toLowerCase();
   const nestedNumbers = e.numbers.map((n) => n.raw_number.toLowerCase()).join(' ');

   return tokens.every((tok) => {
    if (/^\+?\d+x*$/i.test(tok)) {
     const cleanTok = tok.replace(/^\+/, '').replace(/x+$/gi, '');
     if (!cleanTok) return true;
     return (
      hayDigits.startsWith(cleanTok) ||
      hayRange.includes(cleanTok) ||
      haySample.includes(cleanTok) ||
      nestedNumbers.includes(cleanTok) ||
      hayOtp.includes(cleanTok)
     );
    }
    return (
     haySvc.includes(tok) ||
     hayCountry.includes(tok) ||
     hayOp.includes(tok) ||
     hayRange.includes(tok) ||
     haySample.includes(tok)
    );
   });
  });

  return [...list].sort((a, b) => {
   if (sortBy === 'hits') {
    if (b.total_hits !== a.total_hits) return b.total_hits - a.total_hits;
    return b.last_detected_at.localeCompare(a.last_detected_at);
   }
   if (sortBy === 'first_seen') {
    return b.first_detected_at.localeCompare(a.first_detected_at);
   }
   if (sortBy === 'numbers') {
    if (b.captured_numbers_count !== a.captured_numbers_count) {
     return b.captured_numbers_count - a.captured_numbers_count;
    }
    return b.total_hits - a.total_hits;
   }
   if (sortBy === 'prefix') {
    return a.prefix_range.localeCompare(b.prefix_range);
   }
   // Default: last_active (most recent activity first)
   if (b.last_detected_at !== a.last_detected_at) {
    return b.last_detected_at.localeCompare(a.last_detected_at);
   }
   return b.total_hits - a.total_hits;
  });
 }, [snapshot.entries, prefixMode, repeatInfoById, selectedService, selectedCountry, statusFilter, search, sortBy]);

 const filteredNumbers = useMemo(() => {
  const svcUpper = selectedService.trim().toUpperCase();
  const countryUpper = selectedCountry.trim().toUpperCase();
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const list = snapshot.captured_numbers.filter((n) => {
   if (svcUpper !== 'ALL' && n.service !== svcUpper) return false;
   if (countryUpper !== 'ALL' && n.country.toUpperCase() !== countryUpper) return false;
   if (numberKind === 'FULL' && !n.is_full_number) return false;
   if (numberKind === 'EXTENDED' && n.is_full_number) return false;
   if (statusFilter === 'NEW_5M' && !n.is_new) return false;

   if (tokens.length === 0) return true;

   const hayRaw = n.raw_number.toLowerCase();
   const hayDigits = n.clean_digits;
   const hayRange = n.prefix_range.toLowerCase();
   const haySvc = n.service.toLowerCase();
   const hayCountry = n.country.toLowerCase();
   const hayOp = n.operator.toLowerCase();
   const hayOtp = (n.otp_code || '').toLowerCase();

   return tokens.every((tok) => {
    const cleanTok = tok.replace(/^\+/, '');
    return (
     hayRaw.includes(tok) ||
     hayDigits.includes(cleanTok) ||
     hayRange.includes(cleanTok) ||
     haySvc.includes(tok) ||
     hayCountry.includes(tok) ||
     hayOp.includes(tok) ||
     hayOtp.includes(tok)
    );
   });
  });

  return [...list].sort((a, b) => {
   if (sortBy === 'hits') {
    if (b.hits_count !== a.hits_count) return b.hits_count - a.hits_count;
    return b.last_detected_at.localeCompare(a.last_detected_at);
   }
   if (sortBy === 'first_seen') {
    return b.first_detected_at.localeCompare(a.first_detected_at);
   }
   if (sortBy === 'prefix') {
    return a.raw_number.localeCompare(b.raw_number);
   }
   return b.last_detected_at.localeCompare(a.last_detected_at);
  });
 }, [snapshot.captured_numbers, selectedService, selectedCountry, numberKind, statusFilter, search, sortBy]);

 const bulkCopyPrefixes = useMemo(() => {
  const unique = Array.from(
   new Set(filteredEntries.map((e) => e.copy_prefix).filter((p) => p && p !== '+'))
  );
  return unique.join(',');
 }, [filteredEntries]);

 const bulkCopyRanges = useMemo(() => {
  const unique = Array.from(new Set(filteredEntries.map((e) => e.prefix_range).filter(Boolean)));
  return unique.join(',');
 }, [filteredEntries]);

 const bulkCopyNumbers = useMemo(() => {
  const unique = Array.from(new Set(filteredNumbers.map((n) => n.raw_number).filter(Boolean)));
  return unique.join('\n');
 }, [filteredNumbers]);

 const topHitrateCountries = useMemo(() => {
  const platformUpper = hitratePlatform.trim().toUpperCase();
  if (platformUpper === 'ALL') {
   return snapshot.top_countries;
  }

  const byCountry = new Map<
   string,
   { country: string; iso: string; prefixes_count: number; numbers_count: number; total_hits: number }
  >();
  let grandHits = 0;

  snapshot.entries.forEach((e) => {
   if (e.service.toUpperCase() !== platformUpper) return;
   const key = e.country || 'Unknown';
   const hits = Number(e.total_hits || 0);
   grandHits += hits;
   const existing = byCountry.get(key);
   if (existing) {
    existing.prefixes_count += 1;
    existing.numbers_count += Number(e.captured_numbers_count || 0);
    existing.total_hits += hits;
   } else {
    byCountry.set(key, {
     country: key,
     iso: e.iso || '',
     prefixes_count: 1,
     numbers_count: Number(e.captured_numbers_count || 0),
     total_hits: hits,
    });
   }
  });

  return Array.from(byCountry.values())
   .sort((a, b) => b.total_hits - a.total_hits)
   .slice(0, 8)
   .map((c) => ({
    ...c,
    percent: grandHits > 0 ? Number(((c.total_hits / grandHits) * 100).toFixed(1)) : 0,
   }));
 }, [snapshot.top_countries, snapshot.entries, hitratePlatform]);

 const progressPercent = Math.min(
  100,
  Math.max(4, Math.round(((30 - countdownSec) / 30) * 100))
 );

 const exportUrl = route('v3rnet.api.prefix-tracker.export', {
  date: selectedDate,
  service: selectedService,
 });

 return (
  <>
   <Head title={t('Tracker Prefix & Nomor Harian', 'Daily Prefix & Number Tracker')} />
   <div className="mb-6 sm:mb-8 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
     <div>
      <div className="flex flex-wrap items-center gap-2">
       <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-lime-500/15 border border-lime-500/30 text-[10px] font-black tracking-widest text-lime-400 uppercase">
        <span className="w-2 h-2 rounded-full bg-lime-400 animate-ping" />
        {t('STANDBY OTOMATIS 30 DETIK', '30-SECOND AUTO STANDBY')}
       </span>
      </div>
      <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-2">
       PREFIX &amp; NUMBER <span className="text-lime-500">TRACKER</span>
      </h2>

      {/* Switch: All Prefix vs Repeat Prefix */}
      <div className="mt-3.5 inline-flex items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
       <button
        type="button"
        onClick={() => setPrefixMode('ALL')}
        className={`px-3.5 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${
         prefixMode === 'ALL'
          ? 'bg-lime-500 text-neutral-950 shadow-sm shadow-lime-500/25'
          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
        }`}
       >
        <span>{t('Semua Prefix', 'All Prefix')}</span>
        <span
         className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
          prefixMode === 'ALL'
           ? 'bg-neutral-950/20 text-neutral-950'
           : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'
         }`}
        >
         {snapshot.entries.length}
        </span>
       </button>

       <button
        type="button"
        onClick={() => setPrefixMode('REPEAT')}
        className={`px-3.5 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${
         prefixMode === 'REPEAT'
          ? 'bg-amber-400 text-neutral-950 shadow-sm shadow-amber-400/25'
          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
        }`}
       >
        <Sparkles size={12} />
        <span>{t('Repeat Prefix', 'Repeat Prefix')}</span>
        <span
         className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
          prefixMode === 'REPEAT'
           ? 'bg-neutral-950/20 text-neutral-950'
           : 'bg-amber-500/15 text-amber-400'
         }`}
        >
         {repeatPrefixesCount}
        </span>
       </button>
      </div>
     </div>

     <div className="flex flex-wrap items-center gap-2.5">
      {/* Live 30s Engine Heartbeat Widget */}
      <div className="px-3.5 py-2 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center gap-3">
       <Radar size={16} className="text-lime-500 animate-spin" style={{ animationDuration: '5s' }} />
       <div className="min-w-[148px]">
        <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider">
         <span className="text-neutral-500 dark:text-neutral-400">
          {t('Siklus', 'Cycle')} #{snapshot.engine.cycle_count}
         </span>
         <span className="text-lime-500 font-mono">
          {countdownSec}s • {snapshot.engine.last_synced_wib}
         </span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden mt-1">
         <div
          className="h-full bg-gradient-to-r from-lime-500 to-cyan-400 transition-all duration-700"
          style={{ width: `${progressPercent}%` }}
         />
        </div>
       </div>
      </div>

      <button
       onClick={triggerManualSync}
       disabled={syncingManual}
       className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-lime-500 hover:bg-lime-400 disabled:opacity-60 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-lime-500/15"
      >
       <RefreshCw size={14} className={syncingManual ? 'animate-spin' : ''} />
       {t('Sync Sekarang', 'Sync Now')}
      </button>

      <a
       href={exportUrl}
       className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-neutral-900 dark:bg-neutral-800 hover:bg-neutral-800 dark:hover:bg-neutral-700 border border-neutral-700 text-white text-xs font-black uppercase tracking-wider transition-all"
      >
       <Download size={14} className="text-cyan-400" />
       {t('Unduh .TXT', 'Export .TXT')}
      </a>
     </div>
    </div>

   <div className="space-y-5">
    {syncBanner && (
     <div className="px-4 py-2.5 rounded-md bg-lime-500/15 border border-lime-500/40 text-lime-600 dark:text-lime-300 text-xs font-black flex items-center justify-between">
      <span className="flex items-center gap-2">
       <Sparkles size={14} />
       {syncBanner}
      </span>
      <button onClick={() => setSyncBanner('')} className="text-[10px] uppercase underline">
       OK
      </button>
     </div>
    )}

    {/* 1. Daily Recap Date Selector (Rekapan Harian WIB) */}
    <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
     <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 lg:pb-0">
      <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-neutral-400 pr-2 flex-shrink-0">
       <Calendar size={13} className="text-lime-500" />
       {t('Rekapan Harian:', 'Daily Recap:')}
      </span>

      {snapshot.available_dates.slice(0, 7).map((d) => {
       const active = d.date === selectedDate;
       return (
        <button
         key={d.date}
         onClick={() => handleDateChange(d.date)}
         className={`px-3 py-1.5 rounded-md text-xs font-black whitespace-nowrap transition-all flex items-center gap-2 border ${
          active
           ? 'bg-lime-500 text-neutral-950 border-lime-400 shadow-md shadow-lime-500/20'
           : 'bg-neutral-50 dark:bg-neutral-950 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/50'
         }`}
        >
         <span>{d.label}</span>
         <span
          className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
           active ? 'bg-neutral-950/20 text-neutral-950' : 'bg-neutral-200 dark:bg-neutral-800 text-lime-500'
          }`}
         >
          {d.prefixes_count}P / {d.numbers_count}N
         </span>
        </button>
       );
      })}
     </div>

     <div className="flex items-center gap-2 flex-shrink-0">
      <StyledDatePicker
       value={selectedDate}
       max={snapshot.today_wib}
       onChange={handleDateChange}
       todayLabel={t('Hari Ini', 'Today')}
      />
      <span className="text-[11px] font-mono font-bold text-neutral-400">
       WIB {snapshot.now_wib}
      </span>
     </div>
    </div>

    {/* 2. Daily KPI Summary Cards */}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
     <div className="p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span>{t('Total Prefix Harian', 'Daily Unique Prefixes')}</span>
       <Layers size={14} className="text-lime-500" />
      </div>
      <div className="mt-2 flex items-baseline gap-2">
       <span className="text-2xl font-black text-neutral-900 dark:text-white font-mono">
        {snapshot.summary.total_prefixes}
       </span>
       <span className="text-[11px] font-bold text-emerald-400">
        {snapshot.summary.active_now_prefixes} {t('aktif', 'live')}
       </span>
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400">
       +{snapshot.summary.new_last_5m} {t('baru dalam 5 menit terakhir', 'new in last 5 mins')}
      </p>
     </div>

     <div className="p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span>{t('Total Hit Harian', 'Total Daily Hits')}</span>
       <Zap size={14} className="text-amber-400" />
      </div>
      <div className="mt-2 flex items-baseline gap-2">
       <span className="text-2xl font-black text-neutral-900 dark:text-white font-mono">
        {snapshot.summary.total_hits.toLocaleString()}
       </span>
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400">
       {snapshot.summary.total_broadcast_hits.toLocaleString()} {t('event broadcast live', 'live broadcast OTPs')}
      </p>
     </div>

     <div className="p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span>{t('Jam Mulai -> Terakhir', 'First -> Last Detect')}</span>
       <Clock size={14} className="text-violet-400" />
      </div>
      <div className="mt-2 font-mono text-sm font-black text-neutral-900 dark:text-white">
       {snapshot.summary.first_activity_wib} <span className="text-lime-500">→</span> {snapshot.summary.last_activity_wib}
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400">
       {t('Zona Waktu WIB (Asia/Jakarta)', 'WIB Timezone (UTC+7)')}
      </p>
     </div>

     <div className="p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 col-span-2 lg:col-span-1">
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span>{t('Cakupan Jaringan', 'Network Scope')}</span>
       <Database size={14} className="text-emerald-400" />
      </div>
      <div className="mt-2 flex items-baseline gap-2">
       <span className="text-2xl font-black text-neutral-900 dark:text-white font-mono">
        {snapshot.summary.unique_countries}
       </span>
       <span className="text-xs font-bold text-neutral-400">{t('Negara', 'Countries')}</span>
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400">
       {snapshot.summary.unique_services} {t('layanan terklasifikasi', 'classified services')}
      </p>
     </div>
    </div>

    {/* 3. Top Countries Filter Strip + Quick Bulk Copy Bar */}
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
     {/* Top Countries */}
     <div className="xl:col-span-7 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
       <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400">
        {t('Negara Hit Tertinggi (Klik untuk Filter)', 'Top Hit-Rate Countries (Click to Filter)')}
       </span>
       <div className="flex items-center gap-2">
        <StyledSelect
         value={hitratePlatform}
         onChange={setHitratePlatform}
         align="right"
         buttonClassName="!px-2.5 !py-1.5 !text-[10px]"
         options={[
          { value: 'ALL', label: t('Semua Platform', 'All Platforms') },
          ...snapshot.service_breakdown.map((s) => ({
           value: s.service,
           label: s.service,
           badge: s.total_hits,
          })),
         ]}
        />
        {selectedCountry !== 'ALL' && (
         <button
          onClick={() => setSelectedCountry('ALL')}
          className="text-[10px] font-black uppercase text-lime-500 hover:underline"
         >
          {t('Reset Negara', 'Clear Country')} ({selectedCountry})
         </button>
        )}
       </div>
      </div>

      {topHitrateCountries.length > 0 ? (
       <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {topHitrateCountries.map((c) => {
         const active = selectedCountry.toUpperCase() === c.country.toUpperCase();
         return (
          <button
           key={c.country}
           onClick={() => {
            const nextCountry = active ? 'ALL' : c.country;
            setSelectedCountry(nextCountry);
            if (!active && hitratePlatform !== 'ALL') {
             setSelectedService(hitratePlatform);
            }
           }}
           className={`p-2.5 rounded-md border text-left transition-all ${
            active
             ? 'bg-lime-500/15 border-lime-500 text-neutral-900 dark:text-white'
             : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/40'
           }`}
          >
           <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
             <CountryFlag iso={c.iso} country={c.country} className="w-4 h-3 rounded-[2px] flex-shrink-0" />
             <span className="text-xs font-black truncate">{c.country}</span>
            </div>
            <span className="text-[10px] font-mono font-black text-lime-500">{c.percent}%</span>
           </div>
           <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-neutral-400">
            <span>{c.prefixes_count}P • {c.numbers_count}N</span>
            <span className="font-mono text-emerald-400">{c.total_hits} hits</span>
           </div>
          </button>
         );
        })}
       </div>
      ) : (
       <p className="text-xs text-neutral-500 py-3">
        {t('Menunggu data negara dari siklus sinkronisasi...', 'Waiting for country telemetry...')}
       </p>
      )}
     </div>

     {/* Quick Copy Box (Mirip prefix_tracker.py + Copy Nomor Ekstra) */}
     <div className="xl:col-span-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 flex flex-col justify-between gap-3">
      <div className="flex items-center justify-between">
       <span className="text-[10px] font-black uppercase tracking-widest text-lime-500">
        {t('Salin Cepat Hasil Filter', 'Instant Bulk Copy (Filtered)')} — {selectedService}
       </span>
       <span className="text-[10px] font-mono font-bold text-neutral-400">
        {filteredEntries.length} prefix • {filteredNumbers.length} {t('nomor', 'numbers')}
       </span>
      </div>

      <div className="px-3 py-2 rounded bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-xs text-lime-600 dark:text-lime-400 truncate">
       {bulkCopyPrefixes || t('Belum ada prefix pada filter ini', 'No prefixes match current filter')}
      </div>

      <div className="grid grid-cols-3 gap-2">
       <button
        onClick={() => handleCopy(bulkCopyPrefixes, 'bulk-prefix')}
        disabled={!bulkCopyPrefixes}
        className="px-2.5 py-2 rounded-md bg-lime-500 hover:bg-lime-400 disabled:opacity-40 text-neutral-950 text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
       >
        {copiedKey === 'bulk-prefix' ? <Check size={12} /> : <Copy size={12} />}
        {copiedKey === 'bulk-prefix' ? t('Tersalin!', 'Copied!') : '+Prefix'}
       </button>

       <button
        onClick={() => handleCopy(bulkCopyRanges, 'bulk-range')}
        disabled={!bulkCopyRanges}
        className="px-2.5 py-2 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:border-lime-500/50 border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 text-neutral-800 dark:text-neutral-200 text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
       >
        {copiedKey === 'bulk-range' ? <Check size={12} className="text-lime-400" /> : <Hash size={12} />}
        {copiedKey === 'bulk-range' ? t('Tersalin!', 'Copied!') : 'Range XXX'}
       </button>

       <button
        onClick={() => handleCopy(bulkCopyNumbers, 'bulk-numbers')}
        disabled={!bulkCopyNumbers}
        className="px-2.5 py-2 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 disabled:opacity-40 text-cyan-500 dark:text-cyan-300 text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
       >
        {copiedKey === 'bulk-numbers' ? <Check size={12} /> : <PhoneCall size={12} />}
        {copiedKey === 'bulk-numbers' ? t('Tersalin!', 'Copied!') : t('Semua Nomor', 'All Numbers')}
       </button>
      </div>
     </div>
    </div>

    {/* 4. Main Controls: Tabs, Service Chips, Search & Sort */}
    <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 space-y-4">
     {/* View Switcher Tabs + Status Filters */}
     <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
      <div className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-lime-500 text-neutral-950 text-xs font-black uppercase tracking-wider shadow w-fit">
       <Layers size={14} />
       {t('Rekapan Prefix', 'Prefix Recap')} ({filteredEntries.length})
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
       {(
        [
         ['ALL', t('Semua', 'All')],
         ['ACTIVE', t('Aktif Live', 'Live Active')],
         ['WITH_NUMBERS', t('Ada Nomor (>Prefix)', 'Has Numbers (>Prefix)')],
         ['NEW_5M', t('Baru <5m', 'New <5m')],
        ] as [StatusFilter, string][]
       ).map(([key, label]) => (
        <button
         key={key}
         onClick={() => setStatusFilter(key)}
         className={`px-2.5 py-1.5 rounded text-[10px] font-black uppercase tracking-wider transition-all ${
          statusFilter === key
           ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
           : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 hover:text-lime-400'
         }`}
        >
         {label}
        </button>
       ))}
      </div>
     </div>

     {/* Search & Sort Row */}
     <div className="flex flex-col md:flex-row gap-3">
      <div className="relative flex-1">
       <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
       <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t(
         'Cari prefix (+374954), nomor utuh, negara, operator, atau kode OTP...',
         'Search prefix (+374954), full number, country, carrier, or OTP code...'
        )}
        className="w-full pl-10 pr-4 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-sm font-medium outline-none focus:ring-2 focus:ring-lime-500"
       />
      </div>

      <StyledSelect
       value={sortBy}
       onChange={(val) => setSortBy(val as SortOption)}
       align="right"
       className="w-full md:w-auto"
       options={[
        { value: 'last_active', label: t('Urut: Last Detect Terbaru', 'Sort: Latest Activity') },
        { value: 'hits', label: t('Urut: Total Hit Terbanyak', 'Sort: Most Total Hits') },
        { value: 'first_seen', label: t('Urut: Baru Kedetect (Mulai WIB)', 'Sort: Newest First Seen') },
        { value: 'numbers', label: t('Urut: Nomor (>Prefix) Terbanyak', 'Sort: Most Captured Numbers') },
        { value: 'prefix', label: t('Urut: Prefix (A-Z)', 'Sort: Prefix (A-Z)') },
       ]}
      />
     </div>

     {/* Service Chips */}
     <div className="flex flex-wrap gap-2">
      <button
       onClick={() => setSelectedService('ALL')}
       className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
        selectedService === 'ALL'
         ? 'bg-lime-500 text-neutral-950'
         : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-300 hover:text-lime-400'
       }`}
      >
       ALL ({snapshot.summary.total_prefixes})
      </button>

      {snapshot.service_breakdown.map((svc) => {
       const active = selectedService === svc.service;
       return (
        <button
         key={svc.service}
         onClick={() => setSelectedService(active ? 'ALL' : svc.service)}
         className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 ${
          active
           ? 'bg-lime-500 text-neutral-950'
           : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
         }`}
        >
         <span>{svc.service}</span>
         <span
          className={`px-1.5 py-0.2 rounded font-mono text-[9px] ${
           active ? 'bg-neutral-950/20 text-neutral-950' : 'bg-neutral-200 dark:bg-neutral-900 text-lime-500'
          }`}
         >
          {svc.prefixes_count}
          {svc.numbers_count > 0 ? ` • ${svc.numbers_count}N` : ''}
         </span>
        </button>
       );
      })}
     </div>
    </div>

    {/* 5A. PREFIX DAILY RECAP (Mobile Cards + Desktop Table) */}
    <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
      {filteredEntries.length > 0 ? (
       <>
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-neutral-200/70 dark:divide-neutral-800">
         {filteredEntries.map((entry) => {
          const isExpanded = !!expandedIds[entry.id];
          return (
           <div
            key={`m-${entry.id}`}
            className={`p-4 space-y-3 ${entry.is_new ? 'bg-lime-500/[0.06]' : ''}`}
           >
            <div className="flex items-start justify-between gap-2">
             <div className="flex items-center gap-2.5 min-w-0">
              <ServiceLogo service={entry.service} size="sm" />
              <div className="min-w-0">
               <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-sm font-black text-lime-500">
                 {entry.prefix_range}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[9px] font-black uppercase">
                 {entry.service}
                </span>
                {entry.is_new && (
                 <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[9px] font-black uppercase animate-pulse">
                  BARU
                 </span>
                )}
               </div>
               <div className="flex items-center gap-1.5 text-[11px] text-neutral-400 mt-0.5 truncate">
                <CountryFlag iso={entry.iso} country={entry.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
                <span className="truncate">{entry.country} • {entry.operator}</span>
               </div>
              </div>
             </div>

             <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-[11px] font-mono font-black flex-shrink-0">
              <Zap size={10} />
              {entry.total_hits.toLocaleString()}
             </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-neutral-400 bg-neutral-50 dark:bg-neutral-950 px-3 py-2 rounded border border-neutral-200/70 dark:border-neutral-800">
             <span>
              {t('Mulai:', 'First:')} <strong className="text-neutral-700 dark:text-neutral-200">{entry.first_time_wib}</strong>
             </span>
             <span>
              {t('Akhir:', 'Last:')} <strong className={entry.is_recent_hit ? 'text-emerald-400' : 'text-neutral-700 dark:text-neutral-200'}>{entry.last_time_wib}</strong> WIB
             </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
             <div className="flex items-center gap-1.5">
              <button
               type="button"
               onClick={() => handleCopy(entry.copy_prefix, `mp-${entry.id}`)}
               className="px-2.5 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-mono font-black flex items-center gap-1"
              >
               {copiedKey === `mp-${entry.id}` ? <Check size={12} className="text-lime-400" /> : <Copy size={12} />}
               {entry.copy_prefix}
              </button>

              {entry.captured_numbers_count > 0 && (
               <button
                type="button"
                onClick={() => toggleExpand(entry.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-400 text-[10px] font-black"
               >
                <PhoneCall size={11} />
                {entry.captured_numbers_count} {t('Nomor', 'Nums')}
                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
               </button>
              )}
             </div>

             <Link
              href={route('get-number', { range: entry.prefix_range })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-lime-500 text-neutral-950 text-[10px] font-black uppercase"
             >
              {t('Pakai', 'Use')}
              <ArrowUpRight size={12} />
             </Link>
            </div>

            {isExpanded && entry.numbers.length > 0 && (
             <div className="pt-2 space-y-2 border-t border-cyan-500/30">
              {entry.numbers.map((num) => (
               <div
                key={`mn-${num.id}`}
                className="p-2.5 rounded bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2"
               >
                <div className="min-w-0">
                 <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-black text-neutral-900 dark:text-white truncate">{num.raw_number}</span>
                  <span className="px-1 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-black uppercase">
                   {num.is_full_number ? 'FULL' : `+${num.extra_digits}D`}
                  </span>
                 </div>
                 <div className="text-[10px] font-mono text-neutral-400">
                  {num.first_time} → {num.last_time} WIB • {num.hits_count}x
                 </div>
                </div>
                <button
                 type="button"
                 onClick={() => handleCopy(num.raw_number, `mnum-${num.id}`)}
                 className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 flex-shrink-0"
                >
                 {copiedKey === `mnum-${num.id}` ? <Check size={12} className="text-lime-400" /> : <Copy size={12} />}
                </button>
               </div>
              ))}
             </div>
            )}
           </div>
          );
         })}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
         <thead>
          <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[10px] font-black uppercase tracking-widest text-neutral-400">
           <th className="py-3.5 px-4">{t('Layanan', 'Service')}</th>
           <th className="py-3.5 px-4">{t('Prefix Range', 'Prefix Range')}</th>
           <th className="py-3.5 px-4">{t('Negara & Operator', 'Country & Carrier')}</th>
           <th className="py-3.5 px-4">{t('Mulai Detect (WIB)', 'First Seen (WIB)')}</th>
           <th className="py-3.5 px-4">{t('Last Detect (WIB)', 'Last Seen (WIB)')}</th>
           <th className="py-3.5 px-4 text-right">{t('Total Hit', 'Total Hits')}</th>
           <th className="py-3.5 px-4">{t('Nomor (>Prefix)', 'Numbers (>Prefix)')}</th>
           <th className="py-3.5 px-4 text-right">{t('Aksi', 'Actions')}</th>
          </tr>
         </thead>
         <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-sm">
          {filteredEntries.map((entry) => {
           const isExpanded = !!expandedIds[entry.id];
           return (
            <Fragment key={entry.id}>
             <tr
              className={`transition-colors ${
               entry.is_new
                ? 'bg-lime-500/[0.06] hover:bg-lime-500/[0.1]'
                : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
              }`}
             >
              {/* Service */}
              <td className="py-3.5 px-4">
               <div className="flex items-center gap-2.5">
                <ServiceLogo service={entry.service} size="sm" />
                <div>
                 <div className="flex items-center gap-1.5">
                  <span className="font-black text-xs text-neutral-900 dark:text-white">
                   {entry.service}
                  </span>
                  {entry.is_new && (
                   <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[9px] font-black uppercase animate-pulse">
                    BARU
                   </span>
                  )}
                 </div>
                 <span className="text-[10px] font-bold text-neutral-400 uppercase">
                  {entry.source === 'both'
                   ? 'Range + Live'
                   : entry.source === 'global-broadcast'
                   ? 'Live Feed'
                   : entry.tag}
                 </span>
                </div>
               </div>
              </td>

              {/* Prefix Range */}
              <td className="py-3.5 px-4">
               <div className="flex items-center gap-2">
                <span
                 className={`w-2 h-2 rounded-full flex-shrink-0 ${
                  entry.is_currently_active ? 'bg-emerald-400 shadow-sm shadow-emerald-400' : 'bg-neutral-500'
                 }`}
                 title={entry.is_currently_active ? 'Active in latest 30s check' : 'Standby / Earlier today'}
                />
                <div>
                 <span className="font-mono text-sm font-black text-lime-600 dark:text-lime-400">
                  {entry.prefix_range}
                 </span>
                 <span className="block font-mono text-[10px] text-neutral-400">
                  {entry.copy_prefix}
                 </span>
                 {(() => {
                  const rep = repeatInfoById.get(entry.id);
                  if (!rep?.isRepeat || rep.candidates.length === 0) return null;
                  return (
                   <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {rep.candidates.map((cand) => {
                     const candKey = `rep-${entry.id}-${cand}`;
                     return (
                      <button
                       key={cand}
                       type="button"
                       onClick={() => handleCopy(cand, candKey)}
                       title={t('Klik untuk salin nomor repeat', 'Click to copy repeat number')}
                       className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black border transition-colors ${
                        copiedKey === candKey
                         ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                         : 'bg-amber-500/10 border-amber-500/30 text-amber-400 hover:bg-amber-500/20'
                       }`}
                      >
                       {copiedKey === candKey ? 'COPIED' : cand}
                      </button>
                     );
                    })}
                   </div>
                  );
                 })()}
                </div>
               </div>
              </td>

              {/* Country & Operator */}
              <td className="py-3.5 px-4">
               <div className="flex items-center gap-2">
                <CountryFlag iso={entry.iso} country={entry.country} className="w-4 h-3 rounded-[2px] flex-shrink-0" />
                <div className="min-w-0">
                 <div className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate max-w-[160px]">
                  {entry.country}
                 </div>
                 <div className="text-[10px] font-semibold text-neutral-400 truncate max-w-[160px]">
                  {entry.operator}
                 </div>
                </div>
               </div>
              </td>

              {/* First Seen WIB */}
              <td className="py-3.5 px-4 font-mono">
               <span className="text-xs font-bold text-neutral-700 dark:text-neutral-200">
                {entry.first_time_wib}
               </span>
               <span className="block text-[10px] text-neutral-400">WIB</span>
              </td>

              {/* Last Seen WIB */}
              <td className="py-3.5 px-4 font-mono">
               <div className="flex items-center gap-1.5">
                <span
                 className={`text-xs font-black ${
                  entry.is_recent_hit ? 'text-emerald-400' : 'text-neutral-700 dark:text-neutral-200'
                 }`}
                >
                 {entry.last_time_wib}
                </span>
                {entry.duration_label !== '0s' && (
                 <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[9px] font-bold text-neutral-400">
                  {entry.duration_label}
                 </span>
                )}
               </div>
               {entry.sample_otp_code && (
                <span className="block text-[10px] text-amber-400 font-bold">
                 OTP: {entry.sample_otp_code}
                </span>
               )}
              </td>

              {/* Total Hits */}
              <td className="py-3.5 px-4 text-right font-mono">
               <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 text-xs font-black">
                <Zap size={11} />
                {entry.total_hits.toLocaleString()}
               </span>
               {entry.broadcast_hits > 0 && (
                <span className="block text-[10px] text-cyan-400 mt-0.5">
                 {entry.broadcast_hits} live OTP
                </span>
               )}
              </td>

              {/* Captured Numbers (>Prefix) */}
              <td className="py-3.5 px-4">
               {entry.captured_numbers_count > 0 ? (
                <button
                 onClick={() => toggleExpand(entry.id)}
                 className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-500 dark:text-cyan-300 text-xs font-black transition-all"
                >
                 <PhoneCall size={12} />
                 <span>
                  {entry.captured_numbers_count} {t('Nomor', 'Nums')}
                  {entry.full_numbers_count > 0 ? ` (${entry.full_numbers_count} Full)` : ''}
                 </span>
                 {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
               ) : (
                <span className="text-[11px] font-semibold text-neutral-400">
                 {t('Hanya prefix', 'Prefix only')}
                </span>
               )}
               {entry.sample_number && (
                <span className="block font-mono text-[10px] text-neutral-400 mt-0.5 truncate max-w-[155px]">
                 {entry.sample_number}
                </span>
               )}
              </td>

              {/* Actions */}
              <td className="py-3.5 px-4 text-right">
               <div className="inline-flex items-center gap-1.5">
                <button
                 onClick={() => handleCopy(entry.copy_prefix, `p-${entry.id}`)}
                 className="px-2 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 text-[10px] font-mono font-black transition-colors"
                 title={t('Salin +Prefix', 'Copy +Prefix')}
                >
                 {copiedKey === `p-${entry.id}` ? <Check size={13} className="text-lime-400" /> : entry.copy_prefix}
                </button>

                <button
                 onClick={() => handleCopy(entry.prefix_range, `r-${entry.id}`)}
                 className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 transition-colors"
                 title={t('Salin Range XXX', 'Copy Range XXX')}
                >
                 {copiedKey === `r-${entry.id}` ? <Check size={13} className="text-lime-400" /> : <Copy size={13} />}
                </button>

                <Link
                 href={route('get-number', { range: entry.prefix_range })}
                 className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-wider transition-colors"
                >
                 {t('Pakai', 'Use')}
                 <ArrowUpRight size={12} />
                </Link>
               </div>
              </td>
             </tr>

             {/* Expandable Captured Numbers Drawer */}
             {isExpanded && entry.numbers.length > 0 && (
              <tr className="bg-neutral-50/90 dark:bg-neutral-950/90">
               <td colSpan={8} className="px-6 py-4 border-l-4 border-cyan-400">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                 <span className="text-[11px] font-black uppercase tracking-wider text-cyan-400">
                  {t(
                   `Daftar Nomor Lebih Panjang dari Prefix ${entry.prefix_range} (${entry.numbers.length} tersimpan)`,
                   `Captured Numbers Longer Than Prefix ${entry.prefix_range} (${entry.numbers.length} stored)`
                  )}
                 </span>
                 <button
                  onClick={() =>
                   handleCopy(
                    entry.numbers.map((n) => n.raw_number).join('\n'),
                    `exp-all-${entry.id}`
                   )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-cyan-500/15 text-cyan-400 text-[10px] font-black uppercase"
                 >
                  {copiedKey === `exp-all-${entry.id}` ? <Check size={12} /> : <Copy size={12} />}
                  {t('Salin Semua Nomor Ini', 'Copy All Numbers Here')}
                 </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                 {entry.numbers.map((num) => (
                  <div
                   key={num.id}
                   className="p-3 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2"
                  >
                   <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                     <span className="font-mono text-xs font-black text-neutral-900 dark:text-white truncate">
                      {num.raw_number}
                     </span>
                     <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                       num.is_full_number
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-cyan-500/15 text-cyan-400'
                      }`}
                     >
                      {num.is_full_number ? 'FULL' : `+${num.extra_digits}D`}
                     </span>
                    </div>
                    <div className="text-[10px] font-mono text-neutral-400 mt-0.5">
                     {num.first_time} → {num.last_time} WIB • {num.hits_count}x hit
                     {num.otp_code ? ` • OTP ${num.otp_code}` : ''}
                    </div>
                   </div>

                   <button
                    onClick={() => handleCopy(num.raw_number, `num-${num.id}`)}
                    className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-cyan-400 transition-colors flex-shrink-0"
                    title="Copy Number"
                   >
                    {copiedKey === `num-${num.id}` ? (
                     <Check size={13} className="text-lime-400" />
                    ) : (
                     <Copy size={13} />
                    )}
                   </button>
                  </div>
                 ))}
                </div>
               </td>
              </tr>
             )}
            </Fragment>
           );
          })}
         </tbody>
        </table>
       </div>
       </>
      ) : (
       <div className="py-16 text-center px-4">
        <p className="text-sm font-bold text-neutral-500">
         {t(
          'Tidak ada rekapan prefix yang cocok dengan filter saat ini.',
          'No tracked prefixes match your current filters.'
         )}
        </p>
       </div>
      )}
     </div>

    {/* 5B. TAB 2: CAPTURED NUMBERS LONGER THAN PREFIX (hidden per user request) */}
    {false && (
     <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
      {filteredNumbers.length > 0 ? (
       <>
        {/* Mobile Card View for Captured Numbers */}
        <div className="md:hidden divide-y divide-neutral-200/70 dark:divide-neutral-800">
         {filteredNumbers.map((num) => (
          <div key={`mnum-card-${num.id}`} className={`p-4 space-y-2.5 ${num.is_new ? 'bg-cyan-500/[0.06]' : ''}`}>
           <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
             <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-sm font-black text-cyan-400">{num.raw_number}</span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[9px] font-black uppercase">
               {num.is_full_number ? `FULL ${num.clean_digits.length}D` : `+${num.extra_digits}D`}
              </span>
             </div>
             <div className="flex items-center gap-1.5 text-[11px] text-neutral-400 mt-1">
              <ServiceLogo service={num.service} size="sm" />
              <span className="font-bold text-neutral-800 dark:text-neutral-200">{num.service}</span>
              <span>•</span>
              <span className="font-mono text-lime-500">{num.prefix_range}</span>
             </div>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-mono text-[10px] font-black flex-shrink-0">
             {num.hits_count}x
            </span>
           </div>

           <div className="flex items-center justify-between text-[11px] text-neutral-400">
            <div className="flex items-center gap-1.5 truncate">
             <CountryFlag iso={num.iso} country={num.country} className="w-4 h-2.5 rounded-[1px] flex-shrink-0" />
             <span className="truncate">{num.country} • {num.operator}</span>
            </div>
            <span className="font-mono flex-shrink-0">{num.first_time_wib} → {num.last_time_wib}</span>
           </div>

           {num.otp_preview && (
            <p className="text-[11px] font-mono text-neutral-400 bg-neutral-50 dark:bg-neutral-950 p-2 rounded border border-neutral-200/70 dark:border-neutral-800 break-all">
             {num.otp_preview}
            </p>
           )}

           <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5">
             <button
              type="button"
              onClick={() => handleCopy(num.raw_number, `mraw-${num.id}`)}
              className="px-2.5 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-black uppercase flex items-center gap-1"
             >
              {copiedKey === `mraw-${num.id}` ? <Check size={12} className="text-lime-400" /> : <Copy size={12} />}
              {t('Salin', 'Copy')}
             </button>
             {num.otp_code && (
              <button
               type="button"
               onClick={() => handleCopy(num.otp_code || '', `motp-${num.id}`)}
               className="px-2.5 py-1.5 rounded bg-amber-500/15 text-amber-400 font-mono text-[10px] font-black"
              >
               OTP: {num.otp_code}
              </button>
             )}
            </div>
            <Link
             href={route('get-number', { range: num.sub_range })}
             className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-lime-500 text-neutral-950 text-[10px] font-black uppercase"
            >
             {t('Pakai', 'Use')}
             <ArrowUpRight size={12} />
            </Link>
           </div>
          </div>
         ))}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
         <thead>
          <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[10px] font-black uppercase tracking-widest text-neutral-400">
           <th className="py-3.5 px-4">{t('Nomor Tertangkap', 'Captured Number')}</th>
           <th className="py-3.5 px-4">{t('Layanan & Prefix Induk', 'Service & Base Prefix')}</th>
           <th className="py-3.5 px-4">{t('Negara & Operator', 'Country & Carrier')}</th>
           <th className="py-3.5 px-4">{t('Mulai -> Last WIB', 'First -> Last WIB')}</th>
           <th className="py-3.5 px-4">{t('Hit & OTP Preview', 'Hits & OTP Preview')}</th>
           <th className="py-3.5 px-4 text-right">{t('Aksi', 'Actions')}</th>
          </tr>
         </thead>
         <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-sm">
          {filteredNumbers.map((num) => (
           <tr
            key={num.id}
            className={`transition-colors ${
             num.is_new
              ? 'bg-cyan-500/[0.06] hover:bg-cyan-500/[0.1]'
              : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
            }`}
           >
            <td className="py-3.5 px-4">
             <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-black text-cyan-500 dark:text-cyan-300">
               {num.raw_number}
              </span>
              <span
               className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                num.is_full_number
                 ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                 : 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
               }`}
              >
               {num.is_full_number
                ? `FULL ${num.clean_digits.length}D`
                : `+${num.extra_digits} DIGIT`}
              </span>
              {num.is_new && (
               <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[9px] font-black uppercase animate-pulse">
                BARU
               </span>
              )}
             </div>
             <span className="block font-mono text-[10px] text-neutral-400 mt-0.5">
              Digits: {num.clean_digits}
             </span>
            </td>

            <td className="py-3.5 px-4">
             <div className="flex items-center gap-2.5">
              <ServiceLogo service={num.service} size="sm" />
              <div>
               <span className="font-black text-xs text-neutral-900 dark:text-white block">
                {num.service}
               </span>
               <span className="font-mono text-[11px] font-bold text-lime-500">
                {num.prefix_range}
               </span>
              </div>
             </div>
            </td>

            <td className="py-3.5 px-4">
             <div className="flex items-center gap-2">
              <CountryFlag iso={num.iso} country={num.country} className="w-4 h-3 rounded-[2px] flex-shrink-0" />
              <div>
               <div className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                {num.country}
               </div>
               <div className="text-[10px] font-semibold text-neutral-400">{num.operator}</div>
              </div>
             </div>
            </td>

            <td className="py-3.5 px-4 font-mono">
             <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
              {num.first_time_wib} <span className="text-lime-500">→</span> {num.last_time_wib}
             </span>
             <span className="block text-[10px] text-neutral-400">WIB</span>
            </td>

            <td className="py-3.5 px-4">
             <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-mono text-[11px] font-black">
               {num.hits_count}x
              </span>
              {num.otp_code && (
               <button
                onClick={() => handleCopy(num.otp_code || '', `otp-${num.id}`)}
                className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 font-mono text-[11px] font-black flex items-center gap-1"
                title="Copy OTP Code"
               >
                {copiedKey === `otp-${num.id}` ? <Check size={11} /> : null}
                OTP: {num.otp_code}
               </button>
              )}
             </div>
             {num.otp_preview && (
              <p className="text-[11px] text-neutral-400 truncate max-w-[260px] mt-0.5">
               {num.otp_preview}
              </p>
             )}
            </td>

            <td className="py-3.5 px-4 text-right">
             <div className="inline-flex items-center gap-1.5">
              <button
               onClick={() => handleCopy(num.raw_number, `raw-${num.id}`)}
               className="px-2.5 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-cyan-400 text-[10px] font-black uppercase flex items-center gap-1 transition-colors"
              >
               {copiedKey === `raw-${num.id}` ? <Check size={12} className="text-lime-400" /> : <Copy size={12} />}
               {t('Salin', 'Copy')}
              </button>

              <Link
               href={route('get-number', { range: num.sub_range })}
               className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-wider transition-colors"
               title={t('Gunakan sub-prefix nomor ini', 'Use this number sub-prefix')}
              >
               {t('Pakai', 'Use')}
               <ArrowUpRight size={12} />
              </Link>
             </div>
            </td>
           </tr>
          ))}
         </tbody>
        </table>
       </div>
       </>
      ) : (
       <div className="py-16 text-center px-4">
        <p className="text-sm font-bold text-neutral-500">
         {t(
          'Belum ada nomor dengan digit lebih panjang dari prefix pada filter ini.',
          'No numbers longer than base prefix captured for this filter yet.'
         )}
        </p>
        <p className="text-xs text-neutral-400 mt-1">
         {t(
          'Engine standby 30 detik akan otomatis menyimpan setiap nomor penuh / sub-prefix ekstra begitu muncul di live stream.',
          'The 30-second standby engine automatically stores full or extended numbers as soon as they appear in the live stream.'
         )}
        </p>
       </div>
      )}
     </div>
    )}
   </div>
  </>
 );
}

PrefixTrackerIndex.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
