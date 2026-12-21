import { Fragment, useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, router, usePage } from '@inertiajs/react';
import axios from 'axios';
import ServiceLogo from '@/Components/ServiceLogo';
import CountryFlag from '@/Components/CountryFlag';
import StyledSelect from '@/Components/StyledSelect';
import StyledDatePicker from '@/Components/StyledDatePicker';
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
 ArrowUpRight,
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
 Database,
 Download,
 Layers,
 PhoneCall,
 Radar,
 RefreshCw,
 Search,
 Sparkles,
 X,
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
 win_rate?: number | null;
 avg_otp_seconds?: number | null;
 perf_samples?: number;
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
 short_date?: string;
 day_kind?: 'today' | 'yesterday' | 'archive';
 prefixes_count: number;
 numbers_count: number;
 total_hits: number;
 is_today: boolean;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatCompactDate(isoDate: string): string {
 const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
 if (!m) return isoDate;
 const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
 return `${m[3]} ${SHORT_MONTHS[monthIdx]}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
 const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
 if (!m) return isoDate;
 const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
 const y = dt.getUTCFullYear();
 const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
 const da = String(dt.getUTCDate()).padStart(2, '0');
 return `${y}-${mo}-${da}`;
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
 tz_meta?: TimezoneMeta;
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

type SortOption = 'last_active' | 'hits' | 'first_seen' | 'prefix' | 'country';
type StatusFilter = 'ALL' | 'ACTIVE' | 'NEW_5M';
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

function buildAnalyticsUrl(service?: string, search?: string): string {
 const params = new URLSearchParams();
 if (service && service !== 'ALL') {
  params.set('service', service);
 }
 if (search) {
  params.set('search', search);
 }
 const qs = params.toString();
 return qs ? `/prefix-analytics?${qs}` : '/prefix-analytics';
}

export default function PrefixTrackerIndex() {
 const pageProps = usePage().props as unknown as {
  initialTracker: TrackerSnapshot;
  auth?: { user?: { is_admin?: boolean; timezone?: string } };
 };
 const initialTracker = pageProps.initialTracker;
 const isAdmin = Boolean(pageProps.auth?.user?.is_admin);
 const { t } = useLang();

 const [snapshot, setSnapshot] = useState<TrackerSnapshot>(initialTracker);
 const [activeTz, setActiveTz] = useState<string>(() =>
  getStoredClientTimezone(pageProps.auth?.user?.timezone || initialTracker.tz_meta?.tz || DEFAULT_USER_TIMEZONE)
 );
 const activeTzRef = useRef<string>(activeTz);
 activeTzRef.current = activeTz;
 const tzMeta = useMemo(() => resolveTimezoneMeta(activeTz, snapshot.tz_meta), [activeTz, snapshot.tz_meta]);
 const tzAbbr = tzMeta.abbr;
 const [selectedDate, setSelectedDate] = useState<string>(initialTracker.selected_date);
 const [selectedService, setSelectedService] = useState<string>('ALL');
 const [prefixMode, setPrefixMode] = useState<PrefixMode>('ALL');
 const [hitratePlatform, setHitratePlatform] = useState<string>('ALL');
 const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
 const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
 const [search, setSearch] = useState<string>('');
 const [sortBy, setSortBy] = useState<SortOption>('last_active');
 const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
 const [copiedKey, setCopiedKey] = useState<string>('');
 const [syncingManual, setSyncingManual] = useState<boolean>(false);
 const [syncBanner, setSyncBanner] = useState<string>('');
 const [platformModalOpen, setPlatformModalOpen] = useState<boolean>(false);
 const [platformSearch, setPlatformSearch] = useState<string>('');
 const intervalSec = snapshot.engine.standby_interval_sec || 5;
 const [countdownSec, setCountdownSec] = useState<number>(initialTracker.engine.next_sync_in_sec || intervalSec);

 const inFlightRef = useRef<boolean>(false);
 const dateStripRef = useRef<HTMLDivElement | null>(null);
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

 const fetchSnapshot = async (targetDate?: string, tzOverride?: string) => {
  if (inFlightRef.current && !tzOverride) return;
  inFlightRef.current = true;
  const dateParam = targetDate ?? selectedDateRef.current;
  const tzParam = tzOverride ?? activeTzRef.current;
  try {
   const resp = await axios.get<TrackerSnapshot>(
    route('v3rnet.api.prefix-tracker', { date: dateParam, tz: tzParam }),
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
    { date: selectedDate, tz: activeTzRef.current },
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
  const clamped = newDate > snapshot.today_wib ? snapshot.today_wib : newDate;
  setSelectedDate(clamped);
  selectedDateRef.current = clamped;
  fetchSnapshot(clamped);
 };

 const canStepNextDate = selectedDate < snapshot.today_wib;
 const yesterdayWib = useMemo(() => shiftIsoDate(snapshot.today_wib, -1), [snapshot.today_wib]);

 useEffect(() => {
  const container = dateStripRef.current;
  if (!container) return;
  const activeBtn = container.querySelector<HTMLElement>('[data-active-date="true"]');
  if (activeBtn) {
   activeBtn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }
 }, [selectedDate]);

 const realtime = useRealtimeStream<TrackerSnapshot>({
  channel: 'prefix_tracker',
  params: {
   date: selectedDate,
   tz: activeTz,
  },
  onMessage: (snap) => {
   if (snap?.ok) {
    setSnapshot(snap);
    setCountdownSec(snap.engine.next_sync_in_sec || intervalSec);
   }
  },
 });

 // Immediately re-fetch if initial prefetched snapshot timezone differs from user's chosen timezone
 useEffect(() => {
  if (initialTracker.tz_meta?.tz && initialTracker.tz_meta.tz !== activeTzRef.current) {
   fetchSnapshot(selectedDateRef.current, activeTzRef.current);
  }
  return onClientTimezoneChange((nextTz) => {
   if (nextTz && nextTz !== activeTzRef.current) {
    setActiveTz(nextTz);
    activeTzRef.current = nextTz;
    fetchSnapshot(selectedDateRef.current, nextTz);
   }
  });
 }, []);

 // Zero HTTP polling when realtime.js SSE stream is live; fallback polling ONLY if stream is offline
 useEffect(() => {
  if (realtime.status !== 'fallback') {
   return;
  }
  if (!initialTracker.engine.last_synced_at) {
   fetchSnapshot(selectedDateRef.current);
  }

  const pollTimer = setInterval(() => {
   if (document.visibilityState === 'visible') {
    fetchSnapshot(selectedDateRef.current);
   }
  }, 3000);

  return () => clearInterval(pollTimer);
 }, [realtime.status]);

 // Smooth 1-second visual progress ticker (never fires HTTP requests when realtime.js is live)
 useEffect(() => {
  const secTimer = setInterval(() => {
   setCountdownSec((prev) => (prev <= 1 ? intervalSec : prev - 1));
  }, 1000);

  return () => clearInterval(secTimer);
 }, [intervalSec]);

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
   if (sortBy === 'prefix') {
    return a.prefix_range.localeCompare(b.prefix_range);
   }
   if (sortBy === 'country') {
    const cmp = a.country.localeCompare(b.country);
    if (cmp !== 0) return cmp;
    return b.last_detected_at.localeCompare(a.last_detected_at);
   }
   // Default: last_active (most recent activity first)
   if (b.last_detected_at !== a.last_detected_at) {
    return b.last_detected_at.localeCompare(a.last_detected_at);
   }
   return b.total_hits - a.total_hits;
  });
 }, [snapshot.entries, prefixMode, repeatInfoById, selectedService, selectedCountry, statusFilter, search, sortBy]);

 const availableCountries = useMemo(() => {
  const svcUpper = selectedService.trim().toUpperCase();
  const counts = new Map<string, number>();
  for (const e of snapshot.entries) {
   if (prefixMode === 'REPEAT' && !repeatInfoById.get(e.id)?.isRepeat) continue;
   if (svcUpper !== 'ALL' && e.service !== svcUpper) continue;
   if (statusFilter === 'ACTIVE' && !e.is_currently_active) continue;
   if (statusFilter === 'NEW_5M' && !e.is_new) continue;
   const c = (e.country || 'Unknown').trim();
   counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return Array.from(counts.entries())
   .map(([country, count]) => ({ country, count }))
   .sort((a, b) => a.country.localeCompare(b.country));
 }, [snapshot.entries, prefixMode, repeatInfoById, selectedService, statusFilter]);

 const uniqueCopyPrefixes = useMemo(() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of filteredEntries) {
   const val = (e.copy_prefix || '').trim();
   if (!val || seen.has(val)) continue;
   seen.add(val);
   out.push(val);
  }
  return out;
 }, [filteredEntries]);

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
  Math.max(4, Math.round(((intervalSec - countdownSec) / Math.max(1, intervalSec)) * 100))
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
        {t(`STANDBY OTOMATIS ${intervalSec} DETIK`, `${intervalSec}-SECOND AUTO STANDBY`)}
       </span>
      </div>
      <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-2">
       PREFIX &amp; NUMBER <span className="text-lime-500">TRACKER</span>
      </h2>

      {/* Top Mode & Analytics Navigation Row */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
       {isAdmin && (
        <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
         <span className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 flex items-center gap-1.5">
          <Radar size={12} />
          <span>{t('Live Tracker', 'Live Tracker')}</span>
         </span>
         <Link
          href={buildAnalyticsUrl(selectedService)}
          className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 dark:hover:text-lime-400 transition-colors flex items-center gap-1.5"
         >
          <BarChart3 size={12} className="text-lime-500" />
          <span>{t('Pola Jam OTP', 'Time Pattern')}</span>
         </Link>
         <Link
          href="/list-success-prefix"
          className="px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 dark:hover:text-lime-400 transition-colors flex items-center gap-1.5"
         >
          <CheckCircle2 size={12} className="text-lime-500" />
          <span>{t('List Success Prefix', 'List Success Prefix')}</span>
         </Link>
        </div>
       )}

       <div className="inline-flex items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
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
          {realtime.isLive ? 'LIVE • ' : `${countdownSec}s • `}
          {snapshot.engine.last_synced_wib}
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

   <div className="space-y-5 w-full max-w-full min-w-0">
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

    {/* 1. Daily Recap Date Selector (Rekapan Harian WIB — Strict Viewport Bounded + Swipe Strip) */}
    <div className="w-full max-w-full min-w-0 overflow-hidden rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3 sm:p-4 space-y-2.5">
     <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
       <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-neutral-500 dark:text-neutral-400 truncate">
        <Calendar size={13} className="text-lime-500 flex-shrink-0" />
        <span className="truncate">{t('Rekapan Harian', 'Daily Recap')}</span>
       </span>
       <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[10px] font-mono font-bold text-neutral-500 dark:text-neutral-400 flex-shrink-0">
        <Clock size={10} className="text-lime-500" />
        {tzAbbr} {snapshot.now_wib}
       </span>
       <select
        value={activeTz}
        onChange={(e) => {
         const nextTz = e.target.value;
         setActiveTz(nextTz);
         activeTzRef.current = nextTz;
         setStoredClientTimezone(nextTz);
         try {
          (router as unknown as { flushAll?: () => void }).flushAll?.();
         } catch {}
         fetchSnapshot(selectedDateRef.current, nextTz);
         axios.patch(route('profile.timezone.update'), { timezone: nextTz }).catch(() => {});
        }}
        title={t('Ganti Zona Waktu / Jam Negara', 'Switch Operational Timezone')}
        className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[10px] font-bold text-lime-600 dark:text-lime-400 outline-none max-w-[165px] truncate cursor-pointer"
       >
        {TIMEZONE_OPTIONS.map((opt) => (
         <option key={opt.tz} value={opt.tz}>
          {opt.abbr} ({opt.offsetLabel}) • {opt.tz.split('/').pop()?.replace(/_/g, ' ')}
         </option>
        ))}
       </select>
      </div>

      <div className="flex items-center gap-1 flex-shrink-0">
       <button
        type="button"
        onClick={() => handleDateChange(shiftIsoDate(selectedDate, -1))}
        title={t('Hari Sebelumnya', 'Previous Day')}
        className="w-8 h-8 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 hover:border-lime-500/60 text-neutral-600 dark:text-neutral-300 hover:text-lime-500 flex items-center justify-center transition-colors active:scale-95"
       >
        <ChevronLeft size={14} />
       </button>

       <StyledDatePicker
        value={selectedDate}
        max={snapshot.today_wib}
        onChange={handleDateChange}
        todayLabel={t('Hari Ini', 'Today')}
       />

       <button
        type="button"
        disabled={!canStepNextDate}
        onClick={() => canStepNextDate && handleDateChange(shiftIsoDate(selectedDate, 1))}
        title={t('Hari Berikutnya', 'Next Day')}
        className="w-8 h-8 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 hover:border-lime-500/60 disabled:opacity-35 disabled:pointer-events-none text-neutral-600 dark:text-neutral-300 hover:text-lime-500 flex items-center justify-center transition-colors active:scale-95"
       >
        <ChevronRight size={14} />
       </button>
      </div>
     </div>

     <div className="relative w-full max-w-full min-w-0">
      <div
       ref={dateStripRef}
       className="flex items-center gap-1.5 overflow-x-auto overscroll-x-contain snap-x snap-mandatory touch-pan-x no-scrollbar pb-0.5 pr-7 w-full max-w-full"
      >
       {snapshot.available_dates.slice(0, 14).map((d) => {
        const active = d.date === selectedDate;
        const isTodayPill = d.is_today || d.date === snapshot.today_wib;
        const isYesterdayPill = !isTodayPill && (d.day_kind === 'yesterday' || d.date === yesterdayWib);
        const shortDt = d.short_date || formatCompactDate(d.date);

        return (
         <button
          key={d.date}
          type="button"
          data-active-date={active ? 'true' : 'false'}
          onClick={() => handleDateChange(d.date)}
          className={`snap-start px-2.5 py-1.5 rounded-md text-[11px] font-black whitespace-nowrap transition-all flex items-center gap-1.5 border flex-shrink-0 ${
           active
            ? 'bg-lime-500 text-neutral-950 border-lime-400 shadow-sm shadow-lime-500/25'
            : 'bg-neutral-50 dark:bg-neutral-950 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/50'
          }`}
         >
          <span>
           {isTodayPill
            ? t('Hari Ini', 'Today')
            : isYesterdayPill
            ? t('Kemarin', 'Yesterday')
            : shortDt}
          </span>
          {(isTodayPill || isYesterdayPill) && (
           <span className={`text-[10px] font-mono ${active ? 'text-neutral-900/75' : 'text-neutral-400'}`}>
            {shortDt}
           </span>
          )}
          <span
           className={`px-1.5 py-0.5 rounded text-[10px] font-mono leading-none ${
            active ? 'bg-neutral-950/20 text-neutral-950' : 'bg-neutral-200/80 dark:bg-neutral-800 text-lime-500'
           }`}
          >
           {d.numbers_count > 0 ? `${d.prefixes_count}P/${d.numbers_count}N` : `${d.prefixes_count}P`}
          </span>
         </button>
        );
       })}
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-white dark:from-neutral-900 to-transparent" />
     </div>
    </div>

    {/* 2. Daily KPI Summary Cards (Always visible 2x2 on mobile PWA, 4-col on desktop) */}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
     <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span className="truncate">{t('Total Prefix Harian', 'Daily Prefixes')}</span>
       <Layers size={14} className="text-lime-500 flex-shrink-0" />
      </div>
      <div className="mt-2 flex items-baseline gap-2 min-w-0">
       <span className="text-xl sm:text-2xl font-black text-neutral-900 dark:text-white font-mono">
        {snapshot.summary.total_prefixes}
       </span>
       <span className="text-[10px] sm:text-[11px] font-bold text-emerald-400 truncate">
        {snapshot.summary.active_now_prefixes} {t('aktif', 'live')}
       </span>
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400 truncate">
       +{snapshot.summary.new_last_5m} {t('baru 5m terakhir', 'new last 5m')}
      </p>
     </div>

     <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span className="truncate">{t('Total Hit Harian', 'Daily Hits')}</span>
       <Zap size={14} className="text-amber-400 flex-shrink-0" />
      </div>
      <div className="mt-2 flex items-baseline gap-2 min-w-0">
       <span className="text-xl sm:text-2xl font-black text-neutral-900 dark:text-white font-mono">
        {snapshot.summary.total_hits.toLocaleString()}
       </span>
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400 truncate">
       {snapshot.summary.total_broadcast_hits.toLocaleString()} {t('broadcast live', 'live OTPs')}
      </p>
     </div>

     <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span className="truncate">{t('Jam Aktif', 'First -> Last')}</span>
       <Radar size={14} className="text-violet-400 flex-shrink-0" />
      </div>
      <div className="mt-2 font-mono text-xs sm:text-sm font-black text-neutral-900 dark:text-white truncate">
       {snapshot.summary.first_activity_wib} <span className="text-lime-500">→</span> {snapshot.summary.last_activity_wib}
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400 truncate">
       {tzMeta.full_label}
      </p>
     </div>

     <div className="p-3.5 sm:p-4 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 min-w-0">
      <div className="flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-neutral-400">
       <span className="truncate">{t('Cakupan Jaringan', 'Network Scope')}</span>
       <Database size={14} className="text-emerald-400 flex-shrink-0" />
      </div>
      <div className="mt-2 flex items-baseline gap-1.5 min-w-0">
       <span className="text-xl sm:text-2xl font-black text-neutral-900 dark:text-white font-mono">
        {snapshot.summary.unique_countries}
       </span>
       <span className="text-[11px] sm:text-xs font-bold text-neutral-400 truncate">{t('Negara', 'Countries')}</span>
      </div>
      <p className="mt-1 text-[10px] font-bold text-neutral-400 truncate">
       {snapshot.summary.unique_services} {t('layanan', 'services')}
      </p>
     </div>
    </div>

    {/* 3. Top Countries Filter Strip (Full width, Quick Copy removed per request) */}
    <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4">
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
       value={selectedCountry}
       onChange={(val) => setSelectedCountry(val)}
       align="right"
       className="w-full md:w-auto"
       options={[
        { value: 'ALL', label: t(`Negara: Semua (${availableCountries.length})`, `Country: All (${availableCountries.length})`) },
        ...availableCountries.map((c) => ({
         value: c.country,
         label: `${c.country} (${c.count})`,
        })),
       ]}
      />

      <StyledSelect
       value={sortBy}
       onChange={(val) => setSortBy(val as SortOption)}
       align="right"
       className="w-full md:w-auto"
       options={[
        { value: 'last_active', label: t('Urut: Last Detect Terbaru', 'Sort: Latest Activity') },
        { value: 'hits', label: t('Urut: Total Hit Terbanyak', 'Sort: Most Total Hits') },
        { value: 'first_seen', label: t(`Urut: Baru Kedetect (Mulai ${tzAbbr})`, 'Sort: Newest First Seen') },
        { value: 'prefix', label: t('Urut: Prefix (A-Z)', 'Sort: Prefix (A-Z)') },
        { value: 'country', label: t('Urut: Negara (A-Z)', 'Sort: Country (A-Z)') },
       ]}
      />
     </div>

     {/* Service Selector: Mobile Option Popup + Desktop Chips */}
     <div className="md:hidden">
      {(() => {
       const currentSvc = snapshot.service_breakdown.find((s) => s.service === selectedService);
       const currentCount = selectedService === 'ALL'
        ? snapshot.summary.total_prefixes
        : (currentSvc?.prefixes_count ?? 0);
       return (
        <button
         type="button"
         onClick={() => setPlatformModalOpen(true)}
         className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-left transition-all active:scale-[0.99]"
        >
         <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-black uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
           {t('Platform:', 'Platform:')}
          </span>
          <span className="text-xs font-black uppercase tracking-wider text-neutral-900 dark:text-white truncate">
           {selectedService}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-lime-500/20 text-lime-600 dark:text-lime-400 font-mono text-[10px] font-black">
           {currentCount}
          </span>
         </div>
         <ChevronDown className="w-4 h-4 text-neutral-500 flex-shrink-0" />
        </button>
       );
      })()}
     </div>

     <div className="hidden md:flex flex-wrap gap-2">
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

     {/* Quick Copy Box for Filtered Prefixes */}
     <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/70 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
       <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
        <span className="text-neutral-700 dark:text-neutral-200">
         {t('Daftar Prefix Tersedia', 'Available Prefixes')}
        </span>
        <span className="px-2 py-0.5 rounded bg-lime-500/20 text-lime-700 dark:text-lime-400 font-mono text-[11px] font-black">
         {selectedService}
        </span>
        {selectedCountry !== 'ALL' && (
         <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 text-[11px] font-bold">
          {selectedCountry}
         </span>
        )}
        <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
         ({uniqueCopyPrefixes.length} {t('prefix', 'prefixes')})
        </span>
       </div>

       <button
        type="button"
        disabled={uniqueCopyPrefixes.length === 0}
        onClick={() => handleCopy(uniqueCopyPrefixes.join(','), 'copy-all-prefixes')}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-black uppercase tracking-wider transition-all bg-lime-500 text-neutral-950 hover:bg-lime-400 disabled:opacity-40 disabled:cursor-not-allowed"
       >
        {copiedKey === 'copy-all-prefixes' ? (
         <>
          <Check size={13} />
          {t('Tersalin!', 'Copied!')}
         </>
        ) : (
         <>
          <Copy size={13} />
          {t('Salin Semua Prefix', 'Copy All Prefixes')}
         </>
        )}
       </button>
      </div>

      <textarea
       readOnly
       rows={2}
       value={uniqueCopyPrefixes.join(',')}
       onClick={(e) => e.currentTarget.select()}
       placeholder={t('Belum ada prefix untuk filter platform/negara ini...', 'No prefixes for this platform/country filter...')}
       className="w-full px-3 py-2 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-mono text-xs text-neutral-800 dark:text-neutral-200 outline-none focus:ring-2 focus:ring-lime-500 resize-y"
      />
     </div>

     {platformModalOpen && (
      <div
       className="fixed inset-0 z-[70] md:hidden flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
       onClick={() => {
        setPlatformModalOpen(false);
        setPlatformSearch('');
       }}
      >
       <div
        className="w-full sm:max-w-md max-h-[80vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-neutral-900 border-t sm:border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
       >
        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
         <div>
          <h3 className="text-xs font-black uppercase tracking-widest text-neutral-900 dark:text-white">
           {t('Pilih Platform', 'Select Platform')}
          </h3>
          <p className="text-[10px] text-neutral-500 dark:text-neutral-400">
           {snapshot.service_breakdown.length} {t('platform terdeteksi', 'platforms detected')}
          </p>
         </div>
         <button
          type="button"
          onClick={() => {
           setPlatformModalOpen(false);
           setPlatformSearch('');
          }}
          className="p-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          aria-label="Close"
         >
          <X className="w-4 h-4" />
         </button>
        </div>

        <div className="p-3 border-b border-neutral-200 dark:border-neutral-800">
         <div className="relative">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
           type="text"
           value={platformSearch}
           onChange={(e) => setPlatformSearch(e.target.value)}
           placeholder={t('Cari platform (contoh: telegram, whatsapp)...', 'Search platform (e.g. telegram, whatsapp)...')}
           autoFocus
           className="w-full pl-9 pr-8 py-2 rounded-lg bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-bold text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-lime-500"
          />
          {platformSearch && (
           <button
            type="button"
            onClick={() => setPlatformSearch('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
           >
            <X className="w-3.5 h-3.5" />
           </button>
          )}
         </div>
        </div>

        <div className="overflow-y-auto p-3 space-y-1.5">
         {(!platformSearch.trim() || 'all'.includes(platformSearch.trim().toLowerCase())) && (
          <button
           type="button"
           onClick={() => {
            setSelectedService('ALL');
            setPlatformModalOpen(false);
            setPlatformSearch('');
           }}
           className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
            selectedService === 'ALL'
             ? 'bg-lime-500 text-neutral-950'
             : 'bg-neutral-100 dark:bg-neutral-800/80 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-800'
           }`}
          >
           <span>ALL</span>
           <span className={`px-2 py-0.5 rounded font-mono text-[10px] ${
            selectedService === 'ALL' ? 'bg-neutral-950/20 text-neutral-950' : 'bg-neutral-200 dark:bg-neutral-900 text-lime-500'
           }`}>
            {snapshot.summary.total_prefixes}
           </span>
          </button>
         )}

         {snapshot.service_breakdown
          .filter((svc) => svc.service.toLowerCase().includes(platformSearch.trim().toLowerCase()))
          .map((svc) => {
           const active = selectedService === svc.service;
           return (
            <button
             key={svc.service}
             type="button"
             onClick={() => {
              setSelectedService(svc.service);
              setPlatformModalOpen(false);
              setPlatformSearch('');
             }}
             className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
              active
               ? 'bg-lime-500 text-neutral-950'
               : 'bg-neutral-100 dark:bg-neutral-800/80 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-800'
             }`}
            >
             <span className="truncate">{svc.service}</span>
             <span className={`px-2 py-0.5 rounded font-mono text-[10px] flex-shrink-0 ${
              active ? 'bg-neutral-950/20 text-neutral-950' : 'bg-neutral-200 dark:bg-neutral-900 text-lime-500'
             }`}>
              {svc.prefixes_count}
              {svc.numbers_count > 0 ? ` • ${svc.numbers_count}N` : ''}
             </span>
            </button>
           );
          })}

         {snapshot.service_breakdown.filter((svc) =>
          svc.service.toLowerCase().includes(platformSearch.trim().toLowerCase())
         ).length === 0 &&
          !'all'.includes(platformSearch.trim().toLowerCase()) && (
           <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
            {t('Platform tidak ditemukan.', 'No matching platform.')}
           </div>
          )}
        </div>
       </div>
      </div>
     )}
    </div>

    {/* 5A. PREFIX DAILY RECAP (Mobile Cards + Desktop Table) */}
    <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
      {filteredEntries.length > 0 ? (
       <>
        {/* Mobile & Tablet/Small-Laptop Card Grid */}
        <div className="xl:hidden grid grid-cols-1 md:grid-cols-2 gap-3 p-3 sm:p-3.5">
         {filteredEntries.map((entry) => {
          const isExpanded = !!expandedIds[entry.id];
          return (
           <div
            key={`m-${entry.id}`}
            className={`rounded-md border p-3.5 space-y-2.5 min-w-0 flex flex-col justify-between ${
             entry.is_new
              ? 'bg-lime-500/[0.06] border-lime-500/40'
              : 'bg-neutral-50/70 dark:bg-neutral-950/60 border-neutral-200/80 dark:border-neutral-800'
            }`}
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
               {typeof entry.avg_otp_seconds === 'number' && entry.avg_otp_seconds > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-1">
                 <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-mono font-black">
                  Avg OTP: {entry.avg_otp_seconds}s
                 </span>
                </div>
               )}
               {isAdmin && (() => {
                const rep = repeatInfoById.get(entry.id);
                if (!rep?.isRepeat || rep.candidates.length === 0) return null;
                return (
                 <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {rep.candidates.map((cand) => {
                   const candKey = `mrep-${entry.id}-${cand}`;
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
              {t('Akhir:', 'Last:')} <strong className={entry.is_recent_hit ? 'text-emerald-400' : 'text-neutral-700 dark:text-neutral-200'}>{entry.last_time_wib}</strong> {tzAbbr}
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

             <div className="flex items-center gap-1.5">
              {isAdmin && (
               <Link
                href={buildAnalyticsUrl(entry.service, entry.digits_prefix)}
                title={t('Lihat Pola Jam & Probabilitas', 'View Time Pattern & Probability')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:border-lime-500/40 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 text-[10px] font-black uppercase"
               >
                <BarChart3 size={11} className="text-lime-500" />
                <span>{t('Pola', 'Pattern')}</span>
               </Link>
              )}

              <Link
               href={route('get-number', { range: entry.prefix_range })}
               className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-lime-500 text-neutral-950 text-[10px] font-black uppercase"
              >
               {t('Pakai', 'Use')}
               <ArrowUpRight size={12} />
              </Link>
             </div>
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
                  {num.first_time} → {num.last_time} {tzAbbr} • {num.hits_count}x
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

        {/* Desktop Compact 6-Column Table */}
        <div className="hidden xl:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
         <thead>
          <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[10px] font-black uppercase tracking-widest text-neutral-400">
           <th className="py-3 px-2.5 2xl:px-3.5">{t('Layanan', 'Service')}</th>
           <th className="py-3 px-2.5 2xl:px-3.5">{t('Prefix & Negara', 'Prefix & Country')}</th>
           <th className="py-3 px-2.5 2xl:px-3.5">{t(`Waktu Detect (${tzAbbr})`, `First -> Last (${tzAbbr})`)}</th>
           <th className="py-3 px-2.5 2xl:px-3.5 text-right">{t('Total Hit', 'Total Hits')}</th>
           <th className="py-3 px-2.5 2xl:px-3.5">{t('Nomor (>Prefix)', 'Numbers (>Prefix)')}</th>
           <th className="py-3 px-2.5 2xl:px-3.5 text-right">{t('Aksi', 'Actions')}</th>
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
              {/* 1. Service */}
              <td className="py-2.5 px-2.5 2xl:px-3.5 align-top">
               <div className="flex items-center gap-2">
                <ServiceLogo service={entry.service} size="sm" />
                <div className="min-w-0">
                 <div className="flex items-center gap-1.5">
                  <span className="font-black text-xs text-neutral-900 dark:text-white truncate">
                   {entry.service}
                  </span>
                  {entry.is_new && (
                   <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[9px] font-black uppercase animate-pulse">
                    BARU
                   </span>
                  )}
                 </div>
                 <span className="text-[10px] font-bold text-neutral-400 uppercase block truncate max-w-[115px]">
                  {entry.source === 'both'
                   ? 'Range + Live'
                   : entry.source === 'global-broadcast'
                   ? 'Live Feed'
                   : entry.tag}
                 </span>
                </div>
               </div>
              </td>

              {/* 2. Prefix & Country */}
              <td className="py-2.5 px-2.5 2xl:px-3.5 align-top">
               <div className="flex items-start gap-2 min-w-0">
                <span
                 className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${
                  entry.is_currently_active ? 'bg-emerald-400 shadow-sm shadow-emerald-400' : 'bg-neutral-500'
                 }`}
                 title={entry.is_currently_active ? 'Active in latest check' : 'Standby / Earlier today'}
                />
                <div className="min-w-0">
                 <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono text-xs 2xl:text-sm font-black text-lime-600 dark:text-lime-400">
                   {entry.prefix_range}
                  </span>
                  <span className="font-mono text-[10px] text-neutral-400">
                   {entry.copy_prefix}
                  </span>
                 </div>
                 <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                  <CountryFlag iso={entry.iso} country={entry.country} className="w-3.5 h-2.5 rounded-[2px] flex-shrink-0" />
                  <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 truncate max-w-[175px] 2xl:max-w-[225px]">
                   {entry.country} • {entry.operator}
                  </span>
                 </div>
                 {typeof entry.avg_otp_seconds === 'number' && entry.avg_otp_seconds > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                   <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 text-[9px] font-mono font-black">
                    Avg: {entry.avg_otp_seconds}s
                   </span>
                  </div>
                 )}
                 {isAdmin && (() => {
                  const rep = repeatInfoById.get(entry.id);
                  if (!rep?.isRepeat || rep.candidates.length === 0) return null;
                  return (
                   <div className="mt-1 flex flex-wrap items-center gap-1">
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

              {/* 3. Merged First -> Last WIB */}
              <td className="py-2.5 px-2.5 2xl:px-3.5 align-top font-mono whitespace-nowrap">
               <div className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">
                {entry.first_time_wib}{' '}
                <span className="text-neutral-400">→</span>{' '}
                <span className={entry.is_recent_hit ? 'text-emerald-400 font-black' : 'text-neutral-900 dark:text-white font-black'}>
                 {entry.last_time_wib}
                </span>
               </div>
               <div className="flex items-center gap-1.5 mt-0.5">
                {entry.duration_label !== '0s' && (
                 <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[9px] font-bold text-neutral-400">
                  {entry.duration_label}
                 </span>
                )}
                {entry.sample_otp_code && (
                 <span className="text-[10px] text-amber-400 font-bold">
                  OTP: {entry.sample_otp_code}
                 </span>
                )}
               </div>
              </td>

              {/* 4. Total Hits */}
              <td className="py-2.5 px-2.5 2xl:px-3.5 align-top text-right font-mono whitespace-nowrap">
               <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 text-xs font-black">
                <Zap size={11} />
                {entry.total_hits.toLocaleString()}
               </span>
               {entry.broadcast_hits > 0 && (
                <span className="block text-[10px] text-cyan-400 mt-0.5">
                 {entry.broadcast_hits} live OTP
                </span>
               )}
              </td>

              {/* 5. Captured Numbers (>Prefix) */}
              <td className="py-2.5 px-2.5 2xl:px-3.5 align-top">
               {entry.captured_numbers_count > 0 ? (
                <button
                 onClick={() => toggleExpand(entry.id)}
                 className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-500 dark:text-cyan-300 text-[11px] font-black transition-all whitespace-nowrap"
                >
                 <PhoneCall size={11} />
                 <span>
                  {entry.captured_numbers_count} {t('Nomor', 'Nums')}
                  {entry.full_numbers_count > 0 ? ` (${entry.full_numbers_count}F)` : ''}
                 </span>
                 {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
               ) : (
                <span className="text-[11px] font-semibold text-neutral-400 whitespace-nowrap">
                 {t('Hanya prefix', 'Prefix only')}
                </span>
               )}
               {entry.sample_number && (
                <span className="block font-mono text-[10px] text-neutral-400 mt-0.5 truncate max-w-[130px] 2xl:max-w-[155px]">
                 {entry.sample_number}
                </span>
               )}
              </td>

              {/* 6. Actions */}
              <td className="py-2.5 px-2.5 2xl:px-3.5 align-top text-right whitespace-nowrap">
               <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                <button
                 onClick={() => handleCopy(entry.copy_prefix, `p-${entry.id}`)}
                 className="px-2 py-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 text-[10px] font-mono font-black transition-colors whitespace-nowrap"
                 title={t('Salin +Prefix', 'Copy +Prefix')}
                >
                 {copiedKey === `p-${entry.id}` ? <Check size={13} className="text-lime-400" /> : entry.copy_prefix}
                </button>

                <button
                 onClick={() => handleCopy(entry.prefix_range, `r-${entry.id}`)}
                 className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 transition-colors flex-shrink-0"
                 title={t('Salin Range XXX', 'Copy Range XXX')}
                >
                 {copiedKey === `r-${entry.id}` ? <Check size={13} className="text-lime-400" /> : <Copy size={13} />}
                </button>

                {isAdmin && (
                 <Link
                  href={buildAnalyticsUrl(entry.service, entry.digits_prefix)}
                  className="p-1.5 rounded bg-neutral-100 dark:bg-neutral-800 hover:text-lime-400 transition-colors flex-shrink-0"
                  title={t('Lihat Pola Jam & Probabilitas', 'View Time Pattern & Probability')}
                 >
                  <BarChart3 size={13} />
                 </Link>
                )}

                <Link
                 href={route('get-number', { range: entry.prefix_range })}
                 className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-wider transition-colors whitespace-nowrap flex-shrink-0"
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
               <td colSpan={6} className="px-6 py-4 border-l-4 border-cyan-400">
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
                     {num.first_time} → {num.last_time} {tzAbbr} • {num.hits_count}x hit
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

   </div>
  </>
 );
}

PrefixTrackerIndex.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
