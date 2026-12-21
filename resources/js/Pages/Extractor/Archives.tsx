import { useEffect, useMemo, useRef, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import CountryFlag from '@/Components/CountryFlag';
import { useLang } from '@/lib/i18n';
import { resolveCountryByDialCode, resolvePhoneCountry } from '@/lib/phoneCountry';
import { DEFAULT_USER_TIMEZONE, getStoredClientTimezone } from '@/lib/timezone';
import {
    ClientGachaProbeOverlay,
    getAllClientGachaProbes,
    getClientGachaProbe,
} from '@/lib/gachaArchiveSync';
import {
    AlertCircle,
    Calendar,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Copy,
    Crown,
    Download,
    FileDown,
    FileText,
    Filter,
    Flame,
    Folder,
    FolderOpen,
    Layers,
    Loader2,
    PanelLeftClose,
    PanelLeftOpen,
    Radar,
    RefreshCw,
    RotateCcw,
    Search,
    Sparkles,
    Target,
    Trash2,
    Zap,
} from 'lucide-react';

interface ArchiveFileMeta {
    filename: string;
    username: string;
    country_code: string;
    captured_at: string;
    captured_date?: string;
    captured_ts?: number;
    mtime: number;
    size_bytes: number;
    row_count: number;
    merged_files_count?: number;
    raw_rows_scanned?: number;
}

interface TrackerMatchInfo {
    idx?: number;
    prefix: string;
    digits: string;
    has_telegram: boolean;
    is_live: boolean;
    telegram_hits: number;
    total_hits: number;
    country: string;
    iso?: string;
    operator: string;
    services: string[];
    last_detected_at?: string;
}

interface MatchedPrefixSummary {
    idx?: number;
    prefix: string;
    digits: string;
    match_count: number;
    has_telegram: boolean;
    is_live: boolean;
    telegram_hits: number;
    total_hits: number;
    country: string;
    operator: string;
    services: string[];
}

interface GachaHistoryInfo {
    status: 'never' | 'tried' | 'pending' | 'success' | 'invalid_stock';
    reason?: 'out_of_stock' | 'invalid' | string | null;
    count: number;
    success_count: number;
    pending_count: number;
    last_at: string | null;
    last_user: string | null;
}

interface ArchiveRow {
    no: number;
    user_id: string;
    id_digits: number;
    id_first_digit: number;
    phone: string;
    phone_digits: string;
    contact_country_code: string;
    username: string;
    last_seen: string;
    is_premium: boolean;
    mutual_status: string;
    name: string;
    source_file?: string;
    source_user?: string;
    source_captured_at?: string;
    tracker_match: TrackerMatchInfo | null;
    gacha: GachaHistoryInfo;
}

interface CachedViewPayload {
    meta: ArchiveFileMeta | null;
    rows: ArchiveRow[];
    rawRowsScanned: number;
    premiumCount: number;
    regularCount: number;
    freshCount: number;
    gachaTriedCount: number;
    gachaSuccessCount: number;
    trackerTgMatchCount: number;
    trackerAnyMatchCount: number;
    matchedPrefixes: MatchedPrefixSummary[];
    fetchedAt: number;
}

type ArchiveDatePreset = 'ALL' | 'TODAY' | 'YESTERDAY' | '3D' | '7D' | 'CUSTOM';
type FileSortOption = 'newest' | 'most_rows' | 'country' | 'username';
type TierFilter = 'ALL' | 'PREMIUM' | 'REGULAR';
type GachaFilter =
    | 'ALL'
    | 'FRESH'
    | 'TRIED_NO_OTP'
    | 'INVALID_STOCK'
    | 'OTP_SUCCESS'
    | 'ANY_TOUCHED'
    | 'NOT_COPIED_ADMIN';
type TrackerFilter = 'ALL' | 'TG_MATCH' | 'ANY_MATCH' | 'LIVE_MATCH' | 'NO_MATCH';
type LastSeenFilter = 'ALL' | 'LONG_TIME_AGO' | 'INACTIVE_ALL' | 'WITHIN_MONTH' | 'WITHIN_WEEK' | 'RECENTLY' | 'ONLINE';
type DigitFilter = 'ALL' | 'LE_7' | 'LE_8' | 'LE_9' | 'EXACT_5' | 'EXACT_6' | 'EXACT_7' | 'EXACT_8' | 'EXACT_9' | 'EXACT_10';
type IdLeadFilter = 'ALL' | 'LEAD_1_5' | 'LEAD_1_3' | '1' | '2' | '3' | '4' | '5' | '6_PLUS';
type UsernameFilter = 'ALL' | 'HAS_USERNAME' | 'NO_USERNAME';
type MutualFilter = 'ALL' | 'MUTUAL' | 'NON_MUTUAL';
type RowSortOption =
    | 'id_asc'
    | 'last_seen_oldest'
    | 'tracker_tg_hits'
    | 'tracker_all_hits'
    | 'fresh_id_asc'
    | 'premium_first'
    | 'last_seen_newest'
    | 'id_desc'
    | 'phone_asc'
    | 'no_asc';

interface PersistedArchivesUiState {
    selectedFile: string;
    archiveDatePreset: ArchiveDatePreset;
    customDateFrom: string;
    customDateTo: string;
    folderFilter: string;
    fileSearch: string;
    fileSort: FileSortOption;
    folderCollapsed: boolean;
    rowSearch: string;
    tierFilter: TierFilter;
    gachaFilter: GachaFilter;
    trackerFilter: TrackerFilter;
    specificPrefix: string;
    lastSeenFilter: LastSeenFilter;
    digitFilter: DigitFilter;
    idLeadFilter: IdLeadFilter;
    usernameFilter: UsernameFilter;
    mutualFilter: MutualFilter;
    contactCountryFilter: string;
    rowSort: RowSortOption;
    copyDelimiter: 'newline' | 'comma';
    page: number;
}

const ALL_LATEST_KEY = '__ALL_LATEST__';
const UI_STATE_STORAGE_KEY = 'v3rnet_admin_extractor_archives_ui_v3';
const COPIED_PHONES_STORAGE_KEY = 'v3rnet_admin_extractor_copied_phones_v1';

const NEVER_GACHA_SINGLETON: GachaHistoryInfo = Object.freeze({
    status: 'never',
    count: 0,
    success_count: 0,
    pending_count: 0,
    last_at: null,
    last_user: null,
});

// Module-level SPA memory cache: survives Inertia page switches with 0ms latency & zero reset
const spaArchiveCache = new Map<string, CachedViewPayload>();
let spaSavedScrollY = 0;
let spaLastFilesList: ArchiveFileMeta[] | null = null;

const DEFAULT_UI_STATE: PersistedArchivesUiState = {
    selectedFile: '',
    archiveDatePreset: 'ALL',
    customDateFrom: '',
    customDateTo: '',
    folderFilter: 'ALL',
    fileSearch: '',
    fileSort: 'newest',
    folderCollapsed: false,
    rowSearch: '',
    tierFilter: 'ALL',
    gachaFilter: 'ALL',
    trackerFilter: 'ALL',
    specificPrefix: 'ALL',
    lastSeenFilter: 'ALL',
    digitFilter: 'ALL',
    idLeadFilter: 'ALL',
    usernameFilter: 'ALL',
    mutualFilter: 'ALL',
    contactCountryFilter: 'ALL',
    rowSort: 'id_asc',
    copyDelimiter: 'newline',
    page: 1,
};

function loadPersistedUiState(): PersistedArchivesUiState {
    if (typeof window === 'undefined') return DEFAULT_UI_STATE;
    try {
        const raw = window.localStorage.getItem(UI_STATE_STORAGE_KEY);
        if (!raw) return DEFAULT_UI_STATE;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return DEFAULT_UI_STATE;
        return { ...DEFAULT_UI_STATE, ...parsed };
    } catch {
        return DEFAULT_UI_STATE;
    }
}

function loadCopiedPhonesSet(): Set<string> {
    if (typeof window === 'undefined') return new Set();
    try {
        const raw = window.localStorage.getItem(COPIED_PHONES_STORAGE_KEY);
        if (!raw) return new Set();
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
    } catch {
        return new Set();
    }
}

function saveCopiedPhonesSet(set: Set<string>): void {
    if (typeof window === 'undefined') return;
    try {
        const arr = Array.from(set).slice(-5000);
        window.localStorage.setItem(COPIED_PHONES_STORAGE_KEY, JSON.stringify(arr));
    } catch {
        // Ignore quota errors
    }
}

function shiftIsoDateStr(isoDate: string, deltaDays: number): string {
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
    return d.toISOString().slice(0, 10);
}

function getTodayIsoInTz(tz: string): string {
    try {
        const fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz || DEFAULT_USER_TIMEZONE,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        });
        const str = fmt.format(new Date());
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    } catch {}
    return new Date().toISOString().slice(0, 10);
}

function extractPhoneDigitsFast(phone: string): string {
    let out = '';
    for (let i = 0; i < phone.length; i++) {
        const c = phone.charCodeAt(i);
        if (c >= 48 && c <= 57) out += phone[i];
    }
    return out;
}

function isAllAsciiDigits(s: string): boolean {
    if (!s || s === '-') return false;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 48 || c > 57) return false;
    }
    return true;
}

/**
 * Unpacks compact_v1 tuple payload from ExtractorController in ~12-20ms even for 80,000+ rows.
 */
function unpackArchiveApiResponse(data: any): ArchiveRow[] {
    if (Array.isArray(data?.rows)) {
        return data.rows;
    }
    if (!Array.isArray(data?.rows_compact)) {
        return [];
    }

    const sources: [string, string, string][] = Array.isArray(data.sources) ? data.sources : [];
    const prefixesByIdx: TrackerMatchInfo[] = Array.isArray(data.prefixes_by_idx) ? data.prefixes_by_idx : [];
    const compact: any[] = data.rows_compact;
    const out: ArchiveRow[] = new Array(compact.length);

    for (let i = 0; i < compact.length; i++) {
        const r = compact[i];
        // [0:no, 1:uid, 2:phone, 3:uname, 4:lastSeen, 5:flags, 6:cc, 7:name, 8:srcIdx, 9:pIdx, 10:gacha]
        const uid = String(r[1] ?? '-');
        const numericId = isAllAsciiDigits(uid);
        const phone = String(r[2] ?? '-');
        const phoneDigits = phone !== '-' ? extractPhoneDigitsFast(phone) : '';
        const flags = Number(r[5] || 0);
        const src = sources[Number(r[8])] || ['', '', ''];
        const pIdx = Number(r[9]);
        const tm = pIdx >= 0 && pIdx < prefixesByIdx.length ? prefixesByIdx[pIdx] : null;

        const gRaw = r[10];
        let gacha: GachaHistoryInfo = NEVER_GACHA_SINGLETON;
        if (Array.isArray(gRaw)) {
            const stCode = Number(gRaw[0]);
            gacha = {
                status:
                    stCode === 3
                        ? 'success'
                        : stCode === 2
                        ? 'pending'
                        : stCode === 4
                        ? 'invalid_stock'
                        : 'tried',
                reason: stCode === 4 && gRaw[6] ? String(gRaw[6]) : null,
                count: Number(gRaw[1] || 1),
                success_count: Number(gRaw[2] || 0),
                pending_count: Number(gRaw[3] || 0),
                last_at: gRaw[4] ? String(gRaw[4]) : null,
                last_user: gRaw[5] ? String(gRaw[5]) : null,
            };
        }

        const localProbe = phoneDigits ? getClientGachaProbe(phoneDigits) : undefined;
        if (localProbe && gacha.status !== 'success') {
            if (gacha.status === 'never' || (localProbe.status === 'pending' && gacha.status !== 'pending')) {
                gacha = {
                    status: localProbe.status,
                    reason: localProbe.reason,
                    count: Math.max(gacha.count, localProbe.attempts),
                    success_count: 0,
                    pending_count: localProbe.status === 'pending' ? 1 : 0,
                    last_at: localProbe.last_at,
                    last_user: localProbe.last_user || gacha.last_user,
                };
            }
        }

        out[i] = {
            no: Number(r[0] || i + 1),
            user_id: uid,
            id_digits: numericId ? uid.length : 0,
            id_first_digit: numericId ? uid.charCodeAt(0) - 48 : 0,
            phone,
            phone_digits: phoneDigits,
            contact_country_code: String(r[6] ?? '-'),
            username: String(r[3] ?? '-'),
            last_seen: String(r[4] ?? 'Long time ago'),
            is_premium: (flags & 1) !== 0,
            mutual_status: (flags & 2) !== 0 ? 'MUTUAL' : 'NON-MUTUAL',
            name: String(r[7] ?? '-'),
            source_file: src[0],
            source_user: src[1],
            source_captured_at: src[2],
            tracker_match: tm,
            gacha,
        };
    }

    return out;
}

function applyClientGachaProbesToPayload(
    payload: CachedViewPayload,
    probesMap: Map<string, ClientGachaProbeOverlay>
): CachedViewPayload {
    if (probesMap.size === 0 || payload.rows.length === 0) return payload;
    let mutated = false;
    let fresh = 0;
    let tried = 0;
    let succ = 0;

    const nextRows = payload.rows.map((row) => {
        let r = row;
        const ov = row.phone_digits ? probesMap.get(row.phone_digits) : undefined;
        if (ov && row.gacha.status !== 'success') {
            const needsPatch =
                row.gacha.status === 'never' ||
                (ov.status === 'pending' && row.gacha.status !== 'pending') ||
                ov.attempts > row.gacha.count;
            if (needsPatch) {
                mutated = true;
                r = {
                    ...row,
                    gacha: {
                        status: ov.status,
                        reason: ov.reason,
                        count: Math.max(row.gacha.count, ov.attempts),
                        success_count: row.gacha.success_count,
                        pending_count: ov.status === 'pending' ? Math.max(1, row.gacha.pending_count) : row.gacha.pending_count,
                        last_at: ov.last_at,
                        last_user: ov.last_user || row.gacha.last_user,
                    },
                };
            }
        }
        if (r.gacha.status === 'never') {
            fresh++;
        } else {
            tried++;
            if (r.gacha.status === 'success') succ++;
        }
        return r;
    });

    if (!mutated) return payload;
    return {
        ...payload,
        rows: nextRows,
        freshCount: fresh,
        gachaTriedCount: tried,
        gachaSuccessCount: succ,
    };
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRelativeAge(mtimeSec: number, t: (id: string, en: string) => string): { label: string; isRecent: boolean } {
    const nowSec = Math.floor(Date.now() / 1000);
    const diff = Math.max(0, nowSec - mtimeSec);
    const isRecent = diff <= 6 * 3600;
    if (diff < 60) return { label: t('Baru saja', 'Just now'), isRecent: true };
    if (diff < 3600) return { label: `${Math.floor(diff / 60)}${t('m lalu', 'm ago')}`, isRecent: true };
    if (diff < 86400) return { label: `${Math.floor(diff / 3600)}${t('j lalu', 'h ago')}`, isRecent };
    return { label: `${Math.floor(diff / 86400)}${t('h lalu', 'd ago')}`, isRecent: false };
}

function getLastSeenRank(lastSeen: string): { bucket: LastSeenFilter; rank: number; tsScore: number } {
    const s = (lastSeen || '').trim().toLowerCase();
    if (!s || s.includes('long time ago')) {
        return { bucket: 'LONG_TIME_AGO', rank: 1, tsScore: 0 };
    }
    if (s.includes('within a month')) {
        return { bucket: 'WITHIN_MONTH', rank: 2, tsScore: 1 };
    }
    if (s.includes('within a week')) {
        return { bucket: 'WITHIN_WEEK', rank: 3, tsScore: 2 };
    }
    if (s === 'online') {
        return { bucket: 'ONLINE', rank: 6, tsScore: Number.MAX_SAFE_INTEGER };
    }
    if (s.includes('recently')) {
        return { bucket: 'RECENTLY', rank: 5, tsScore: Number.MAX_SAFE_INTEGER - 10 };
    }
    const parsedMs = Date.parse(lastSeen.replace(' UTC', 'Z'));
    if (!Number.isNaN(parsedMs)) {
        const ageDays = (Date.now() - parsedMs) / 86400000;
        if (ageDays > 30) return { bucket: 'LONG_TIME_AGO', rank: 1, tsScore: parsedMs };
        if (ageDays > 7) return { bucket: 'WITHIN_MONTH', rank: 2, tsScore: parsedMs };
        if (ageDays > 1) return { bucket: 'WITHIN_WEEK', rank: 3, tsScore: parsedMs };
        return { bucket: 'RECENTLY', rank: 4, tsScore: parsedMs };
    }
    return { bucket: 'RECENTLY', rank: 4, tsScore: 3 };
}

function compareNumericIdAsc(aId: string, aDigits: number, bId: string, bDigits: number): number {
    const aValid = aDigits > 0 ? aDigits : 999;
    const bValid = bDigits > 0 ? bDigits : 999;
    if (aValid !== bValid) return aValid - bValid;
    return aId.localeCompare(bId);
}

export default function ExtractorArchives({
    files: initialFiles,
    today_local: serverTodayLocal,
}: {
    files: ArchiveFileMeta[];
    today_local?: string;
}) {
    const { t } = useLang();
    const pageProps = usePage().props as unknown as {
        auth?: { user?: { timezone?: string } };
        realtime?: { token?: string; path?: string; local_port?: number } | null;
    };
    const activeTz = getStoredClientTimezone(pageProps.auth?.user?.timezone || DEFAULT_USER_TIMEZONE);
    const rtToken = pageProps.realtime?.token || '';
    const rtLocalPort = pageProps.realtime?.local_port || 3105;

    const todayIso = useMemo(
        () => serverTodayLocal || getTodayIsoInTz(activeTz),
        [serverTodayLocal, activeTz]
    );
    const yesterdayIso = useMemo(() => shiftIsoDateStr(todayIso, -1), [todayIso]);

    const persistedRef = useRef<PersistedArchivesUiState>(loadPersistedUiState());
    const initUi = persistedRef.current;

    const [files, setFiles] = useState<ArchiveFileMeta[]>(() => {
        if (initialFiles && initialFiles.length > 0) {
            spaLastFilesList = initialFiles;
            return initialFiles;
        }
        return spaLastFilesList || [];
    });

    const [archiveDatePreset, setArchiveDatePreset] = useState<ArchiveDatePreset>(initUi.archiveDatePreset);
    const [customDateFrom, setCustomDateFrom] = useState<string>(initUi.customDateFrom);
    const [customDateTo, setCustomDateTo] = useState<string>(initUi.customDateTo);

    const resolveDateBounds = (
        preset: ArchiveDatePreset,
        cFrom: string,
        cTo: string
    ): { dateFrom: string; dateTo: string } => {
        if (preset === 'TODAY') return { dateFrom: todayIso, dateTo: todayIso };
        if (preset === 'YESTERDAY') return { dateFrom: yesterdayIso, dateTo: yesterdayIso };
        if (preset === '3D') return { dateFrom: shiftIsoDateStr(todayIso, -2), dateTo: todayIso };
        if (preset === '7D') return { dateFrom: shiftIsoDateStr(todayIso, -6), dateTo: todayIso };
        if (preset === 'CUSTOM') return { dateFrom: cFrom, dateTo: cTo };
        return { dateFrom: '', dateTo: '' };
    };

    const resolveInitialTarget = (fileList: ArchiveFileMeta[], savedTarget: string): string => {
        if (savedTarget === ALL_LATEST_KEY && fileList.length > 0) return ALL_LATEST_KEY;
        if (savedTarget && fileList.some((f) => f.filename === savedTarget)) return savedTarget;
        return fileList[0]?.filename ?? '';
    };

    const buildCacheKey = (target: string, dFrom: string, dTo: string, fUser: string): string => {
        if (target !== ALL_LATEST_KEY) return `file:${target}`;
        return `all:${dFrom}|${dTo}|${fUser || 'ALL'}|${activeTz}`;
    };

    const initialTarget = resolveInitialTarget(initialFiles || spaLastFilesList || [], initUi.selectedFile);
    const initBounds = resolveDateBounds(initUi.archiveDatePreset, initUi.customDateFrom, initUi.customDateTo);
    const initialCacheKey = buildCacheKey(initialTarget, initBounds.dateFrom, initBounds.dateTo, initUi.folderFilter);
    const initialCached = initialTarget ? spaArchiveCache.get(initialCacheKey) : undefined;

    const [selectedFile, setSelectedFile] = useState<string>(initialTarget);
    const [folderFilter, setFolderFilter] = useState<string>(initUi.folderFilter);
    const [fileSearch, setFileSearch] = useState<string>(initUi.fileSearch);
    const [fileSort, setFileSort] = useState<FileSortOption>(initUi.fileSort);
    const [folderCollapsed, setFolderCollapsed] = useState<boolean>(initUi.folderCollapsed);

    const [loadingView, setLoadingView] = useState<boolean>(false);
    const [refreshingFiles, setRefreshingFiles] = useState<boolean>(false);
    const [viewError, setViewError] = useState<string>('');

    const [rows, setRows] = useState<ArchiveRow[]>(() => initialCached?.rows ?? []);
    const [rawRowsScanned, setRawRowsScanned] = useState<number>(() => initialCached?.rawRowsScanned ?? 0);
    const [activeMeta, setActiveMeta] = useState<ArchiveFileMeta | null>(() => initialCached?.meta ?? null);
    const [premiumCount, setPremiumCount] = useState<number>(() => initialCached?.premiumCount ?? 0);
    const [regularCount, setRegularCount] = useState<number>(() => initialCached?.regularCount ?? 0);
    const [freshCount, setFreshCount] = useState<number>(() => initialCached?.freshCount ?? 0);
    const [gachaTriedCount, setGachaTriedCount] = useState<number>(() => initialCached?.gachaTriedCount ?? 0);
    const [gachaSuccessCount, setGachaSuccessCount] = useState<number>(() => initialCached?.gachaSuccessCount ?? 0);
    const [trackerTgMatchCount, setTrackerTgMatchCount] = useState<number>(() => initialCached?.trackerTgMatchCount ?? 0);
    const [trackerAnyMatchCount, setTrackerAnyMatchCount] = useState<number>(() => initialCached?.trackerAnyMatchCount ?? 0);
    const [matchedPrefixes, setMatchedPrefixes] = useState<MatchedPrefixSummary[]>(() => initialCached?.matchedPrefixes ?? []);

    // Sniper Filters & Sorting (all persisted!)
    const [rowSearch, setRowSearch] = useState<string>(initUi.rowSearch);
    const [tierFilter, setTierFilter] = useState<TierFilter>(initUi.tierFilter);
    const [gachaFilter, setGachaFilter] = useState<GachaFilter>(initUi.gachaFilter);
    const [trackerFilter, setTrackerFilter] = useState<TrackerFilter>(initUi.trackerFilter);
    const [specificPrefix, setSpecificPrefix] = useState<string>(initUi.specificPrefix);
    const [lastSeenFilter, setLastSeenFilter] = useState<LastSeenFilter>(initUi.lastSeenFilter);
    const [digitFilter, setDigitFilter] = useState<DigitFilter>(initUi.digitFilter);
    const [idLeadFilter, setIdLeadFilter] = useState<IdLeadFilter>(initUi.idLeadFilter);
    const [usernameFilter, setUsernameFilter] = useState<UsernameFilter>(initUi.usernameFilter);
    const [mutualFilter, setMutualFilter] = useState<MutualFilter>(initUi.mutualFilter);
    const [contactCountryFilter, setContactCountryFilter] = useState<string>(initUi.contactCountryFilter);
    const [rowSort, setRowSort] = useState<RowSortOption>(initUi.rowSort);
    const [copyDelimiter, setCopyDelimiter] = useState<'newline' | 'comma'>(initUi.copyDelimiter);
    const [page, setPage] = useState<number>(Math.max(1, Number(initUi.page) || 1));

    const [copiedKey, setCopiedKey] = useState<string>('');
    const [deletingFile, setDeletingFile] = useState<string>('');
    const [copiedPhones, setCopiedPhones] = useState<Set<string>>(() => loadCopiedPhonesSet());
    const [showAllCountries, setShowAllCountries] = useState<boolean>(false);

    const PAGE_SIZE = 50;

    useEffect(() => {
        if (initialFiles) {
            setFiles(initialFiles);
            spaLastFilesList = initialFiles;
        }
    }, [initialFiles]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const stateToSave: PersistedArchivesUiState = {
            selectedFile,
            archiveDatePreset,
            customDateFrom,
            customDateTo,
            folderFilter,
            fileSearch,
            fileSort,
            folderCollapsed,
            rowSearch,
            tierFilter,
            gachaFilter,
            trackerFilter,
            specificPrefix,
            lastSeenFilter,
            digitFilter,
            idLeadFilter,
            usernameFilter,
            mutualFilter,
            contactCountryFilter,
            rowSort,
            copyDelimiter,
            page,
        };
        try {
            window.localStorage.setItem(UI_STATE_STORAGE_KEY, JSON.stringify(stateToSave));
        } catch {}
    }, [
        selectedFile,
        archiveDatePreset,
        customDateFrom,
        customDateTo,
        folderFilter,
        fileSearch,
        fileSort,
        folderCollapsed,
        rowSearch,
        tierFilter,
        gachaFilter,
        trackerFilter,
        specificPrefix,
        lastSeenFilter,
        digitFilter,
        idLeadFilter,
        usernameFilter,
        mutualFilter,
        contactCountryFilter,
        rowSort,
        copyDelimiter,
        page,
    ]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        if (spaSavedScrollY > 0) {
            const targetY = spaSavedScrollY;
            requestAnimationFrame(() => {
                window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
            });
        }
        const onScroll = () => {
            spaSavedScrollY = window.scrollY;
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, []);

    const applyPayloadToState = (payload: CachedViewPayload) => {
        setRows(payload.rows);
        setRawRowsScanned(payload.rawRowsScanned);
        setActiveMeta(payload.meta);
        setPremiumCount(payload.premiumCount);
        setRegularCount(payload.regularCount);
        setFreshCount(payload.freshCount);
        setGachaTriedCount(payload.gachaTriedCount);
        setGachaSuccessCount(payload.gachaSuccessCount);
        setTrackerTgMatchCount(payload.trackerTgMatchCount);
        setTrackerAnyMatchCount(payload.trackerAnyMatchCount);
        setMatchedPrefixes(payload.matchedPrefixes);
    };

    const loadArchive = async (
        targetFile: string,
        opts: {
            resetPage?: boolean;
            forceNetwork?: boolean;
            silentBackground?: boolean;
            datePresetOverride?: ArchiveDatePreset;
            customFromOverride?: string;
            customToOverride?: string;
            folderUserOverride?: string;
        } = {}
    ) => {
        if (!targetFile) {
            setRows([]);
            setActiveMeta(null);
            return;
        }

        setSelectedFile(targetFile);
        if (opts.resetPage) {
            setPage(1);
            setSpecificPrefix('ALL');
        }

        const effPreset = opts.datePresetOverride ?? archiveDatePreset;
        const effFrom = opts.customFromOverride ?? customDateFrom;
        const effTo = opts.customToOverride ?? customDateTo;
        const effFolder = opts.folderUserOverride ?? folderFilter;
        const bounds = resolveDateBounds(effPreset, effFrom, effTo);
        const cacheKey = buildCacheKey(targetFile, bounds.dateFrom, bounds.dateTo, effFolder);

        const cached = spaArchiveCache.get(cacheKey);
        if (cached && !opts.forceNetwork) {
            const syncedCached = applyClientGachaProbesToPayload(cached, getAllClientGachaProbes());
            if (syncedCached !== cached) {
                spaArchiveCache.set(cacheKey, syncedCached);
            }
            applyPayloadToState(syncedCached);
            setViewError('');
            if (!opts.silentBackground) {
                return;
            }
        }

        if (!opts.silentBackground) {
            setLoadingView(true);
        }
        setViewError('');

        try {
            const queryParams: Record<string, string> = {
                file: targetFile,
                tz: activeTz,
            };
            if (targetFile === ALL_LATEST_KEY) {
                if (bounds.dateFrom) queryParams.date_from = bounds.dateFrom;
                if (bounds.dateTo) queryParams.date_to = bounds.dateTo;
                if (effFolder && effFolder !== 'ALL') queryParams.folder_user = effFolder;
            }

            let respData: any = null;
            if (rtToken && typeof window !== 'undefined') {
                const qs = new URLSearchParams({
                    ...queryParams,
                    token: rtToken,
                }).toString();
                const tryRealtimeUrl = async (url: string) => {
                    const r = await axios.get(url, { timeout: 12000, withCredentials: false });
                    if (r.data?.ok) return r.data;
                    throw new Error('realtime miss');
                };
                try {
                    respData = await tryRealtimeUrl(`/v3rnet/realtime/archive-view?${qs}`);
                } catch {
                    if (
                        window.location.protocol === 'http:' &&
                        (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
                    ) {
                        try {
                            respData = await tryRealtimeUrl(
                                `http://${window.location.hostname}:${rtLocalPort}/archive-view?${qs}`
                            );
                        } catch {}
                    }
                }
            }

            if (!respData) {
                const resp = await axios.get(route('v3rnet.api.extractor-archives.view', queryParams), {
                    timeout: 45000,
                });
                respData = resp.data;
            }

            if (respData?.ok) {
                const unpackedRows = unpackArchiveApiResponse(respData);
                const payload: CachedViewPayload = {
                    meta: respData.meta || null,
                    rows: unpackedRows,
                    rawRowsScanned: Number(respData.raw_rows_scanned || unpackedRows.length),
                    premiumCount: Number(respData.premium_count || 0),
                    regularCount: Number(respData.regular_count || 0),
                    freshCount: Number(respData.fresh_count || 0),
                    gachaTriedCount: Number(respData.gacha_tried_count || 0),
                    gachaSuccessCount: Number(respData.gacha_success_count || 0),
                    trackerTgMatchCount: Number(respData.tracker_tg_match_count || 0),
                    trackerAnyMatchCount: Number(respData.tracker_any_match_count || 0),
                    matchedPrefixes: respData.matched_prefixes || [],
                    fetchedAt: Date.now(),
                };
                spaArchiveCache.set(cacheKey, payload);
                applyPayloadToState(payload);
            } else if (!opts.silentBackground) {
                setViewError(respData?.message || t('Gagal memuat arsip.', 'Failed to load archive.'));
            }
        } catch (err: any) {
            if (!opts.silentBackground) {
                setViewError(err?.response?.data?.message || t('Gagal memuat file arsip.', 'Failed to load archive file.'));
            }
        } finally {
            if (!opts.silentBackground) {
                setLoadingView(false);
            }
        }
    };

    useEffect(() => {
        const syncProbes = () => {
            const probes = getAllClientGachaProbes();
            if (probes.size === 0) return;
            for (const [k, v] of Array.from(spaArchiveCache.entries())) {
                const patched = applyClientGachaProbesToPayload(v, probes);
                if (patched !== v) {
                    spaArchiveCache.set(k, patched);
                }
            }
            setRows((prevRows) => {
                if (prevRows.length === 0) return prevRows;
                const dummy: CachedViewPayload = {
                    meta: activeMeta,
                    rows: prevRows,
                    rawRowsScanned,
                    premiumCount,
                    regularCount,
                    freshCount,
                    gachaTriedCount,
                    gachaSuccessCount,
                    trackerTgMatchCount,
                    trackerAnyMatchCount,
                    matchedPrefixes,
                    fetchedAt: Date.now(),
                };
                const patched = applyClientGachaProbesToPayload(dummy, probes);
                if (patched === dummy) return prevRows;
                setFreshCount(patched.freshCount);
                setGachaTriedCount(patched.gachaTriedCount);
                setGachaSuccessCount(patched.gachaSuccessCount);
                return patched.rows;
            });
        };

        syncProbes();
        window.addEventListener('v3rnet:gacha-probe-recorded', syncProbes);
        return () => window.removeEventListener('v3rnet:gacha-probe-recorded', syncProbes);
    }, []);

    useEffect(() => {
        if (!initialTarget) return;
        if (spaArchiveCache.has(initialCacheKey)) {
            const synced = applyClientGachaProbesToPayload(
                spaArchiveCache.get(initialCacheKey)!,
                getAllClientGachaProbes()
            );
            spaArchiveCache.set(initialCacheKey, synced);
            applyPayloadToState(synced);
            loadArchive(initialTarget, { resetPage: false, forceNetwork: true, silentBackground: true });
        } else {
            loadArchive(initialTarget, { resetPage: false, forceNetwork: true });
        }
    }, []);

    const handleDatePresetChange = (
        nextPreset: ArchiveDatePreset,
        nextCustomFrom = customDateFrom,
        nextCustomTo = customDateTo
    ) => {
        setArchiveDatePreset(nextPreset);
        setCustomDateFrom(nextCustomFrom);
        setCustomDateTo(nextCustomTo);
        if (selectedFile === ALL_LATEST_KEY) {
            loadArchive(ALL_LATEST_KEY, {
                resetPage: true,
                datePresetOverride: nextPreset,
                customFromOverride: nextCustomFrom,
                customToOverride: nextCustomTo,
            });
        }
    };

    const handleFolderFilterChange = (nextFolder: string) => {
        setFolderFilter(nextFolder);
        if (selectedFile === ALL_LATEST_KEY) {
            loadArchive(ALL_LATEST_KEY, {
                resetPage: true,
                folderUserOverride: nextFolder,
            });
        }
    };

    const handleRefreshAll = async () => {
        setRefreshingFiles(true);
        try {
            const resp = await axios.get(route('v3rnet.api.extractor-archives.files', { tz: activeTz }), {
                timeout: 12000,
            });
            if (resp.data?.ok && Array.isArray(resp.data.files)) {
                const nextFiles: ArchiveFileMeta[] = resp.data.files;
                setFiles(nextFiles);
                spaLastFilesList = nextFiles;
                spaArchiveCache.clear();
                const nextTarget =
                    selectedFile && (selectedFile === ALL_LATEST_KEY || nextFiles.some((f) => f.filename === selectedFile))
                        ? selectedFile
                        : (nextFiles[0]?.filename ?? '');
                if (nextTarget) {
                    await loadArchive(nextTarget, { resetPage: false, forceNetwork: true });
                }
            }
        } finally {
            setRefreshingFiles(false);
        }
    };

    const markPhonesCopied = (digitsList: string[]) => {
        if (digitsList.length === 0) return;
        setCopiedPhones((prev) => {
            const next = new Set(prev);
            for (const d of digitsList) {
                if (d) next.add(d);
            }
            saveCopiedPhonesSet(next);
            return next;
        });
    };

    const handleCopy = (val: string, key: string, phoneDigitsToMark?: string[]) => {
        if (!val) return;
        navigator.clipboard?.writeText(val);
        setCopiedKey(key);
        if (phoneDigitsToMark && phoneDigitsToMark.length > 0) {
            markPhonesCopied(phoneDigitsToMark);
        }
        setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1500);
    };

    const handleDeleteFile = async (filename: string) => {
        if (!confirm(t(`Hapus arsip ${filename}?`, `Delete archive ${filename}?`))) return;
        setDeletingFile(filename);
        try {
            const resp = await axios.delete(route('v3rnet.api.extractor-archives.delete'), {
                data: { file: filename },
            });
            if (resp.data?.ok) {
                spaArchiveCache.clear();
                const next = files.filter((f) => f.filename !== filename);
                setFiles(next);
                spaLastFilesList = next;
                if (selectedFile === filename) {
                    if (next.length > 0) {
                        loadArchive(next[0].filename, { resetPage: true, forceNetwork: true });
                    } else {
                        setSelectedFile('');
                        setRows([]);
                        setActiveMeta(null);
                    }
                } else if (selectedFile === ALL_LATEST_KEY) {
                    loadArchive(ALL_LATEST_KEY, { resetPage: false, forceNetwork: true });
                }
            }
        } finally {
            setDeletingFile('');
        }
    };

    // Date counts & distinct available archive dates
    const archiveDatesBreakdown = useMemo(() => {
        const byDate = new Map<string, { filesCount: number; rowsCount: number }>();
        let todayFiles = 0;
        let yesterdayFiles = 0;

        for (const f of files) {
            const d = f.captured_date || f.captured_at.slice(0, 10);
            if (d === todayIso) todayFiles++;
            if (d === yesterdayIso) yesterdayFiles++;
            const cur = byDate.get(d) || { filesCount: 0, rowsCount: 0 };
            cur.filesCount++;
            cur.rowsCount += f.row_count;
            byDate.set(d, cur);
        }

        const datesList = Array.from(byDate.entries())
            .map(([date, info]) => ({ date, ...info }))
            .sort((a, b) => b.date.localeCompare(a.date));

        return { todayFiles, yesterdayFiles, datesList };
    }, [files, todayIso, yesterdayIso]);

    const currentDateBounds = useMemo(
        () => resolveDateBounds(archiveDatePreset, customDateFrom, customDateTo),
        [archiveDatePreset, customDateFrom, customDateTo, todayIso, yesterdayIso]
    );

    // Filter files by Date Bounds first so user folders & merged count reflect the active date filter
    const dateFilteredFiles = useMemo(() => {
        const { dateFrom, dateTo } = currentDateBounds;
        if (!dateFrom && !dateTo) return files;
        return files.filter((f) => {
            const d = f.captured_date || f.captured_at.slice(0, 10);
            if (dateFrom && d < dateFrom) return false;
            if (dateTo && d > dateTo) return false;
            return true;
        });
    }, [files, currentDateBounds]);

    const userFolders = useMemo(() => {
        const counts = new Map<string, { count: number; totalRows: number; latestMtime: number }>();
        for (const f of dateFilteredFiles) {
            const u = f.username || '-';
            const cur = counts.get(u) || { count: 0, totalRows: 0, latestMtime: 0 };
            cur.count += 1;
            cur.totalRows += f.row_count;
            cur.latestMtime = Math.max(cur.latestMtime, f.mtime);
            counts.set(u, cur);
        }
        return Array.from(counts.entries())
            .map(([username, info]) => ({ username, ...info }))
            .sort((a, b) => b.latestMtime - a.latestMtime);
    }, [dateFilteredFiles]);

    const filteredFiles = useMemo(() => {
        const q = fileSearch.trim().toLowerCase();
        const list = dateFilteredFiles.filter((f) => {
            if (folderFilter !== 'ALL' && f.username !== folderFilter) return false;
            if (!q) return true;
            return (
                f.filename.toLowerCase().includes(q) ||
                f.username.toLowerCase().includes(q) ||
                f.country_code.toLowerCase().includes(q) ||
                `+${f.country_code}`.includes(q) ||
                (f.captured_date || '').includes(q)
            );
        });

        return [...list].sort((a, b) => {
            if (fileSort === 'most_rows') {
                if (b.row_count !== a.row_count) return b.row_count - a.row_count;
                return b.mtime - a.mtime;
            }
            if (fileSort === 'country') {
                const cmp = a.country_code.localeCompare(b.country_code);
                if (cmp !== 0) return cmp;
                return b.mtime - a.mtime;
            }
            if (fileSort === 'username') {
                const cmp = a.username.localeCompare(b.username);
                if (cmp !== 0) return cmp;
                return b.mtime - a.mtime;
            }
            return (b.captured_ts ?? b.mtime) - (a.captured_ts ?? a.mtime);
        });
    }, [dateFilteredFiles, folderFilter, fileSearch, fileSort]);

    const scopedFilesForMerge = useMemo(() => {
        if (folderFilter === 'ALL') return dateFilteredFiles;
        return dateFilteredFiles.filter((f) => f.username === folderFilter);
    }, [dateFilteredFiles, folderFilter]);

    const scopedRowsEstimate = useMemo(
        () => scopedFilesForMerge.reduce((acc, f) => acc + f.row_count, 0),
        [scopedFilesForMerge]
    );

    const totalAllRowsEstimate = useMemo(() => files.reduce((acc, f) => acc + f.row_count, 0), [files]);

    const digitDistribution = useMemo(() => {
        const map = new Map<number, number>();
        for (const r of rows) {
            if (r.id_digits > 0) {
                map.set(r.id_digits, (map.get(r.id_digits) ?? 0) + 1);
            }
        }
        return Array.from(map.entries())
            .map(([digits, count]) => ({ digits, count }))
            .sort((a, b) => a.digits - b.digits);
    }, [rows]);

    const contactCountries = useMemo(() => {
        const map = new Map<
            string,
            { code: string; country: string; iso: string; count: number; freshCount: number }
        >();
        for (const r of rows) {
            const rawDigits = r.phone_digits || '';
            const rawCode = r.contact_country_code && r.contact_country_code !== '-' ? r.contact_country_code : '';
            if (!rawDigits && !rawCode) continue;

            const info = rawDigits
                ? resolvePhoneCountry(rawDigits)
                : resolveCountryByDialCode(rawCode);
            if (!info.code || info.code === '0') continue;

            const existing = map.get(info.code);
            const isFresh = (r.gacha?.status || 'never') === 'never';
            if (existing) {
                existing.count += 1;
                if (isFresh) existing.freshCount += 1;
            } else {
                map.set(info.code, {
                    code: info.code,
                    country: info.country,
                    iso: info.iso,
                    count: 1,
                    freshCount: isFresh ? 1 : 0,
                });
            }
        }
        const total = Math.max(1, rows.length);
        return Array.from(map.values())
            .sort((a, b) => b.count - a.count)
            .map((item) => ({
                ...item,
                percent: Number(((item.count / total) * 100).toFixed(1)),
            }));
    }, [rows]);

    const visibleCountryCards = useMemo(() => {
        if (showAllCountries || contactCountries.length <= 8) {
            return contactCountries;
        }
        return contactCountries.slice(0, 8);
    }, [contactCountries, showAllCountries]);

    const filteredRows = useMemo(() => {
        const q = rowSearch.trim().toLowerCase();
        const qDigits = q.replace(/\D+/g, '');

        const list = rows.filter((r) => {
            if (tierFilter === 'PREMIUM' && !r.is_premium) return false;
            if (tierFilter === 'REGULAR' && r.is_premium) return false;

            const gStatus = r.gacha?.status || 'never';
            if (gachaFilter === 'FRESH' && gStatus !== 'never') return false;
            if (
                gachaFilter === 'TRIED_NO_OTP' &&
                gStatus !== 'tried' &&
                gStatus !== 'pending' &&
                gStatus !== 'invalid_stock'
            ) {
                return false;
            }
            if (gachaFilter === 'INVALID_STOCK' && gStatus !== 'invalid_stock') return false;
            if (gachaFilter === 'OTP_SUCCESS' && gStatus !== 'success') return false;
            if (gachaFilter === 'ANY_TOUCHED' && gStatus === 'never') return false;
            if (gachaFilter === 'NOT_COPIED_ADMIN' && r.phone_digits && copiedPhones.has(r.phone_digits)) return false;

            const tm = r.tracker_match;
            if (trackerFilter === 'TG_MATCH' && (!tm || !tm.has_telegram)) return false;
            if (trackerFilter === 'ANY_MATCH' && !tm) return false;
            if (trackerFilter === 'LIVE_MATCH' && (!tm || !tm.is_live)) return false;
            if (trackerFilter === 'NO_MATCH' && tm !== null) return false;
            if (specificPrefix !== 'ALL') {
                if (!tm || tm.digits !== specificPrefix) {
                    if (!r.phone_digits.startsWith(specificPrefix)) return false;
                }
            }

            if (lastSeenFilter !== 'ALL') {
                const ls = getLastSeenRank(r.last_seen);
                if (lastSeenFilter === 'INACTIVE_ALL') {
                    if (ls.bucket !== 'LONG_TIME_AGO' && ls.bucket !== 'WITHIN_MONTH') return false;
                } else if (ls.bucket !== lastSeenFilter) {
                    return false;
                }
            }

            if (digitFilter !== 'ALL') {
                const d = r.id_digits;
                if (d <= 0) return false;
                if (digitFilter === 'LE_7' && d > 7) return false;
                if (digitFilter === 'LE_8' && d > 8) return false;
                if (digitFilter === 'LE_9' && d > 9) return false;
                if (digitFilter === 'EXACT_5' && d !== 5) return false;
                if (digitFilter === 'EXACT_6' && d !== 6) return false;
                if (digitFilter === 'EXACT_7' && d !== 7) return false;
                if (digitFilter === 'EXACT_8' && d !== 8) return false;
                if (digitFilter === 'EXACT_9' && d !== 9) return false;
                if (digitFilter === 'EXACT_10' && d !== 10) return false;
            }

            if (idLeadFilter !== 'ALL') {
                const fd = r.id_first_digit;
                if (fd <= 0) return false;
                if (idLeadFilter === 'LEAD_1_5' && (fd < 1 || fd > 5)) return false;
                if (idLeadFilter === 'LEAD_1_3' && (fd < 1 || fd > 3)) return false;
                if (idLeadFilter === '6_PLUS' && fd < 6) return false;
                if (['1', '2', '3', '4', '5'].includes(idLeadFilter) && String(fd) !== idLeadFilter) return false;
            }

            if (usernameFilter === 'HAS_USERNAME' && (!r.username || r.username === '-')) return false;
            if (usernameFilter === 'NO_USERNAME' && r.username && r.username !== '-') return false;
            if (mutualFilter === 'MUTUAL' && r.mutual_status !== 'MUTUAL') return false;
            if (mutualFilter === 'NON_MUTUAL' && r.mutual_status === 'MUTUAL') return false;
            if (contactCountryFilter !== 'ALL') {
                const resolvedCode = r.phone_digits
                    ? resolvePhoneCountry(r.phone_digits).code
                    : r.contact_country_code;
                if (resolvedCode !== contactCountryFilter && r.contact_country_code !== contactCountryFilter) {
                    return false;
                }
            }

            if (!q) return true;

            if (qDigits.length >= 3 && r.phone_digits.includes(qDigits)) return true;
            return (
                r.phone.toLowerCase().includes(q) ||
                r.username.toLowerCase().includes(q) ||
                r.user_id.toLowerCase().includes(q) ||
                r.name.toLowerCase().includes(q) ||
                r.last_seen.toLowerCase().includes(q) ||
                (r.source_user || '').toLowerCase().includes(q) ||
                (r.tracker_match?.prefix || '').toLowerCase().includes(q) ||
                (r.tracker_match?.country || '').toLowerCase().includes(q)
            );
        });

        return [...list].sort((a, b) => {
            if (rowSort === 'id_asc') {
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'id_desc') {
                return compareNumericIdAsc(b.user_id, b.id_digits, a.user_id, a.id_digits);
            }
            if (rowSort === 'last_seen_oldest') {
                const ra = getLastSeenRank(a.last_seen);
                const rb = getLastSeenRank(b.last_seen);
                if (ra.rank !== rb.rank) return ra.rank - rb.rank;
                if (ra.tsScore !== rb.tsScore) return ra.tsScore - rb.tsScore;
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'last_seen_newest') {
                const ra = getLastSeenRank(a.last_seen);
                const rb = getLastSeenRank(b.last_seen);
                if (rb.rank !== ra.rank) return rb.rank - ra.rank;
                if (rb.tsScore !== ra.tsScore) return rb.tsScore - ra.tsScore;
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'tracker_tg_hits') {
                const aTg = a.tracker_match?.has_telegram ? 1 : 0;
                const bTg = b.tracker_match?.has_telegram ? 1 : 0;
                if (bTg !== aTg) return bTg - aTg;
                const aLive = a.tracker_match?.is_live ? 1 : 0;
                const bLive = b.tracker_match?.is_live ? 1 : 0;
                if (bLive !== aLive) return bLive - aLive;
                const aHits = a.tracker_match?.telegram_hits ?? -1;
                const bHits = b.tracker_match?.telegram_hits ?? -1;
                if (bHits !== aHits) return bHits - aHits;
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'tracker_all_hits') {
                const aLive = a.tracker_match?.is_live ? 1 : 0;
                const bLive = b.tracker_match?.is_live ? 1 : 0;
                if (bLive !== aLive) return bLive - aLive;
                const aHits = a.tracker_match?.total_hits ?? -1;
                const bHits = b.tracker_match?.total_hits ?? -1;
                if (bHits !== aHits) return bHits - aHits;
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'fresh_id_asc') {
                const aFresh = (a.gacha?.status || 'never') === 'never' ? 1 : 0;
                const bFresh = (b.gacha?.status || 'never') === 'never' ? 1 : 0;
                if (bFresh !== aFresh) return bFresh - aFresh;
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'premium_first') {
                if (a.is_premium !== b.is_premium) return a.is_premium ? -1 : 1;
                return compareNumericIdAsc(a.user_id, a.id_digits, b.user_id, b.id_digits);
            }
            if (rowSort === 'phone_asc') {
                return a.phone.localeCompare(b.phone);
            }
            return a.no - b.no;
        });
    }, [
        rows,
        rowSearch,
        tierFilter,
        gachaFilter,
        trackerFilter,
        specificPrefix,
        lastSeenFilter,
        digitFilter,
        idLeadFilter,
        usernameFilter,
        mutualFilter,
        contactCountryFilter,
        rowSort,
        copiedPhones,
    ]);

    const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedRows = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredRows.slice(start, start + PAGE_SIZE);
    }, [filteredRows, safePage]);

    const activeFilterCount = useMemo(() => {
        let c = 0;
        if (rowSearch.trim()) c++;
        if (tierFilter !== 'ALL') c++;
        if (gachaFilter !== 'ALL') c++;
        if (trackerFilter !== 'ALL') c++;
        if (specificPrefix !== 'ALL') c++;
        if (lastSeenFilter !== 'ALL') c++;
        if (digitFilter !== 'ALL') c++;
        if (idLeadFilter !== 'ALL') c++;
        if (usernameFilter !== 'ALL') c++;
        if (mutualFilter !== 'ALL') c++;
        if (contactCountryFilter !== 'ALL') c++;
        return c;
    }, [
        rowSearch,
        tierFilter,
        gachaFilter,
        trackerFilter,
        specificPrefix,
        lastSeenFilter,
        digitFilter,
        idLeadFilter,
        usernameFilter,
        mutualFilter,
        contactCountryFilter,
    ]);

    const resetAllSniperFilters = () => {
        setRowSearch('');
        setTierFilter('ALL');
        setGachaFilter('ALL');
        setTrackerFilter('ALL');
        setSpecificPrefix('ALL');
        setLastSeenFilter('ALL');
        setDigitFilter('ALL');
        setIdLeadFilter('ALL');
        setUsernameFilter('ALL');
        setMutualFilter('ALL');
        setContactCountryFilter('ALL');
        setRowSort('id_asc');
        setPage(1);
    };

    const applyPreset = (preset: 'OLDEST_FRESH' | 'TRACKER_TG_FRESH' | 'TARGET_9D_1_5' | 'PREMIUM_FRESH') => {
        setRowSearch('');
        setSpecificPrefix('ALL');
        setUsernameFilter('ALL');
        setMutualFilter('ALL');
        setContactCountryFilter('ALL');
        setPage(1);

        if (preset === 'OLDEST_FRESH') {
            setTierFilter('ALL');
            setGachaFilter('FRESH');
            setTrackerFilter('ALL');
            setLastSeenFilter('INACTIVE_ALL');
            setDigitFilter('LE_9');
            setIdLeadFilter('ALL');
            setRowSort('id_asc');
        } else if (preset === 'TRACKER_TG_FRESH') {
            setTierFilter('ALL');
            setGachaFilter('FRESH');
            setTrackerFilter('TG_MATCH');
            setLastSeenFilter('ALL');
            setDigitFilter('ALL');
            setIdLeadFilter('ALL');
            setRowSort('tracker_tg_hits');
        } else if (preset === 'TARGET_9D_1_5') {
            setTierFilter('ALL');
            setGachaFilter('FRESH');
            setTrackerFilter('ALL');
            setLastSeenFilter('ALL');
            setDigitFilter('EXACT_9');
            setIdLeadFilter('LEAD_1_5');
            setRowSort('last_seen_oldest');
        } else if (preset === 'PREMIUM_FRESH') {
            setTierFilter('PREMIUM');
            setGachaFilter('FRESH');
            setTrackerFilter('ALL');
            setLastSeenFilter('ALL');
            setDigitFilter('ALL');
            setIdLeadFilter('ALL');
            setRowSort('id_asc');
        }
    };

    const filteredValidPhones = useMemo(
        () => filteredRows.filter((r) => r.phone && r.phone !== '-'),
        [filteredRows]
    );

    const formattedCopyPhones = useMemo(() => {
        const sep = copyDelimiter === 'comma' ? ',' : '\n';
        return filteredValidPhones.map((r) => r.phone).join(sep);
    }, [filteredValidPhones, copyDelimiter]);

    const matchedPrefixesCommaString = useMemo(
        () => matchedPrefixes.map((mp) => mp.prefix).join(','),
        [matchedPrefixes]
    );

    const handleExportFilteredTxt = () => {
        if (filteredRows.length === 0) return;
        const header = 'No\tUser ID\tPhone Number\tUsername\tLast Seen\tPremium\tMutual Status\tName\n';
        const body = filteredRows
            .map((r, idx) => {
                const uname = r.username === '-' ? '-' : r.username.replace(/^@/, '');
                const prem = r.is_premium ? 'YES' : 'NO';
                return `${idx + 1}\t${r.user_id}\t${r.phone}\t${uname}\t${r.last_seen}\t${prem}\t${r.mutual_status}\t${r.name}`;
            })
            .join('\n');
        const blob = new Blob([header + body + '\n'], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const tag = selectedFile === ALL_LATEST_KEY ? 'gabungan_arsip' : selectedFile.replace(/\.txt$/i, '');
        a.href = url;
        a.download = `filtered_${tag}_${filteredRows.length}rows.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const mergedScopeTitle = useMemo(() => {
        if (archiveDatePreset === 'TODAY') return t('Gabungkan Arsip Hari Ini', "Merge Today's Archives");
        if (archiveDatePreset === 'YESTERDAY') return t('Gabungkan Arsip Kemarin', "Merge Yesterday's Archives");
        if (archiveDatePreset === '3D') return t('Gabungkan Arsip 3 Hari Terakhir', 'Merge Last 3 Days Archives');
        if (archiveDatePreset === '7D') return t('Gabungkan Arsip 7 Hari Terakhir', 'Merge Last 7 Days Archives');
        if (archiveDatePreset === 'CUSTOM' && (customDateFrom || customDateTo)) {
            const label =
                customDateFrom && customDateTo && customDateFrom === customDateTo
                    ? customDateFrom
                    : `${customDateFrom || '...'} - ${customDateTo || '...'}`;
            return t(`Gabungkan Arsip (${label})`, `Merge Archives (${label})`);
        }
        return t('Gabungkan Semua Arsip (100% Tanpa Batas)', 'Merge All Archives (100% Uncapped)');
    }, [archiveDatePreset, customDateFrom, customDateTo, t]);

    return (
        <AuthenticatedLayout
            header={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-lg bg-lime-500/15 border border-lime-500/30 flex items-center justify-center text-lime-500">
                            <FolderOpen size={18} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-lg font-black tracking-tight text-neutral-900 dark:text-white">
                                    {t('Arsip & Sniper TG Extractor (Admin)', 'TG Extractor Sniper & Archives (Admin)')}
                                </h2>
                                <span className="px-2 py-0.5 rounded bg-lime-500 text-neutral-950 text-[10px] font-black uppercase tracking-wider">
                                    TURBO CACHE
                                </span>
                            </div>
                            <p className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                                storage/app/extractor_archives • {files.length} {t('file', 'files')} •{' '}
                                {totalAllRowsEstimate.toLocaleString()} {t('baris mentah', 'total raw rows')}
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setFolderCollapsed((v) => !v)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                        >
                            {folderCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
                            {folderCollapsed ? t('Tampilkan Folder', 'Show Folder') : t('Layar Penuh Tabel', 'Full Table')}
                        </button>

                        <button
                            type="button"
                            disabled={refreshingFiles}
                            onClick={handleRefreshAll}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black bg-lime-500 text-neutral-950 hover:bg-lime-400 transition-colors disabled:opacity-50"
                        >
                            <RefreshCw size={13} className={refreshingFiles ? 'animate-spin' : ''} />
                            {t('Cek Arsip Terbaru', 'Sync Latest Archives')}
                        </button>
                    </div>
                </div>
            }
        >
            <Head title={t('Arsip & Sniper TG Extractor', 'TG Extractor Archives')} />

            <div className="max-w-[1600px] mx-auto px-3 sm:px-5 py-4 sm:py-5">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Left: Folder, Date Filter & Latest Archives Browser */}
                    {!folderCollapsed && (
                        <div className="lg:col-span-4 xl:col-span-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-3 h-fit">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
                                    <Folder size={15} className="text-lime-500" />
                                    {t('Filter Tanggal & Arsip', 'Date Filter & Archives')}
                                </div>
                                <select
                                    value={fileSort}
                                    onChange={(e) => setFileSort(e.target.value as FileSortOption)}
                                    className="px-2 py-1 rounded-md bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                >
                                    <option value="newest">{t('Urut: Terbaru', 'Sort: Newest')}</option>
                                    <option value="most_rows">{t('Urut: Kontak Terbanyak', 'Sort: Most Contacts')}</option>
                                    <option value="country">{t('Urut: Kode Negara', 'Sort: Country Code')}</option>
                                    <option value="username">{t('Urut: User A-Z', 'Sort: User A-Z')}</option>
                                </select>
                            </div>

                            {/* Archive Date Filter Presets (Semua, Hari Ini, Kemarin, 3H, 7H, Pilih Tanggal) */}
                            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/70 p-2.5 space-y-2">
                                <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-neutral-500">
                                    <span className="inline-flex items-center gap-1">
                                        <Calendar size={12} className="text-lime-500" />
                                        {t('Tanggal Arsip:', 'Archive Date:')}
                                    </span>
                                    <span className="font-mono text-lime-500">
                                        {dateFilteredFiles.length} {t('file', 'files')}
                                    </span>
                                </div>

                                <div className="grid grid-cols-3 gap-1">
                                    {(
                                        [
                                            ['ALL', `${t('Semua', 'All')} (${files.length})`],
                                            ['TODAY', `${t('Hari Ini', 'Today')} (${archiveDatesBreakdown.todayFiles})`],
                                            ['YESTERDAY', `${t('Kemarin', 'Yesterday')} (${archiveDatesBreakdown.yesterdayFiles})`],
                                            ['3D', t('3 Hari', '3 Days')],
                                            ['7D', t('7 Hari', '7 Days')],
                                            ['CUSTOM', t('Pilih Tgl', 'Pick Date')],
                                        ] as [ArchiveDatePreset, string][]
                                    ).map(([key, label]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            onClick={() => handleDatePresetChange(key)}
                                            className={`px-2 py-1.5 rounded text-[10px] font-black transition-all truncate ${
                                                archiveDatePreset === key
                                                    ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                                    : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200/80 dark:border-neutral-800 hover:border-lime-500/50'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>

                                {archiveDatePreset === 'CUSTOM' && (
                                    <div className="space-y-2 pt-1">
                                        <div className="grid grid-cols-2 gap-1.5">
                                            <div>
                                                <label className="block text-[9px] font-bold uppercase text-neutral-400 mb-0.5">
                                                    {t('Dari Tanggal', 'From Date')}
                                                </label>
                                                <input
                                                    type="date"
                                                    value={customDateFrom}
                                                    onChange={(e) =>
                                                        handleDatePresetChange('CUSTOM', e.target.value, customDateTo || e.target.value)
                                                    }
                                                    className="w-full px-2 py-1 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-[10px] font-mono text-neutral-800 dark:text-neutral-200 outline-none"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-[9px] font-bold uppercase text-neutral-400 mb-0.5">
                                                    {t('Sampai Tanggal', 'To Date')}
                                                </label>
                                                <input
                                                    type="date"
                                                    value={customDateTo}
                                                    onChange={(e) =>
                                                        handleDatePresetChange('CUSTOM', customDateFrom || e.target.value, e.target.value)
                                                    }
                                                    className="w-full px-2 py-1 rounded bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-[10px] font-mono text-neutral-800 dark:text-neutral-200 outline-none"
                                                />
                                            </div>
                                        </div>

                                        {archiveDatesBreakdown.datesList.length > 0 && (
                                            <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto pt-0.5">
                                                {archiveDatesBreakdown.datesList.map((dItem) => {
                                                    const isExact =
                                                        customDateFrom === dItem.date && customDateTo === dItem.date;
                                                    return (
                                                        <button
                                                            key={dItem.date}
                                                            type="button"
                                                            onClick={() =>
                                                                handleDatePresetChange('CUSTOM', dItem.date, dItem.date)
                                                            }
                                                            className={`px-2 py-0.5 rounded font-mono text-[9px] font-bold border ${
                                                                isExact
                                                                    ? 'bg-lime-500 text-neutral-950 border-lime-500'
                                                                    : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800'
                                                            }`}
                                                        >
                                                            {dItem.date} ({dItem.filesCount})
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Combined All Matching Archives Card (100% Uncapped!) */}
                            {scopedFilesForMerge.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => loadArchive(ALL_LATEST_KEY, { resetPage: true })}
                                    className={`w-full text-left rounded-lg border p-2.5 transition-all ${
                                        selectedFile === ALL_LATEST_KEY
                                            ? 'border-lime-500 bg-gradient-to-r from-lime-500/20 via-emerald-500/10 to-transparent shadow-sm'
                                            : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/70 hover:border-lime-500/50'
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                            <Flame size={14} className="text-lime-500 flex-shrink-0" />
                                            <span className="text-xs font-black text-neutral-900 dark:text-white truncate">
                                                {mergedScopeTitle}
                                            </span>
                                        </div>
                                        <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 font-mono text-[9px] font-black flex-shrink-0">
                                            {scopedFilesForMerge.length} FILE
                                        </span>
                                    </div>
                                    <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1">
                                        {t(
                                            `Gabung penuh ~${scopedRowsEstimate.toLocaleString()} baris tanpa batas 20rb (otomatis hapus duplikat)`,
                                            `Full uncapped merge across ~${scopedRowsEstimate.toLocaleString()} rows (deduplicated)`
                                        )}
                                    </p>
                                </button>
                            )}

                            {/* Search file */}
                            <div className="relative">
                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                                <input
                                    type="text"
                                    value={fileSearch}
                                    onChange={(e) => setFileSearch(e.target.value)}
                                    placeholder={t('Cari user, +kode negara, tanggal, file...', 'Search user, +country, date, file...')}
                                    className="w-full pl-8 pr-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                                />
                            </div>

                            {/* Folder by Username */}
                            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                                <button
                                    type="button"
                                    onClick={() => handleFolderFilterChange('ALL')}
                                    className={`px-2 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
                                        folderFilter === 'ALL'
                                            ? 'bg-lime-500 text-neutral-950'
                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                    }`}
                                >
                                    ALL ({dateFilteredFiles.length})
                                </button>
                                {userFolders.map((uf) => (
                                    <button
                                        key={uf.username}
                                        type="button"
                                        onClick={() =>
                                            handleFolderFilterChange(folderFilter === uf.username ? 'ALL' : uf.username)
                                        }
                                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold transition-all ${
                                            folderFilter === uf.username
                                                ? 'bg-lime-500 text-neutral-950'
                                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                        }`}
                                    >
                                        <Folder size={10} />
                                        <span>{uf.username}</span>
                                        <span className="opacity-70 font-mono">({uf.count})</span>
                                    </button>
                                ))}
                            </div>

                            {/* File list */}
                            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
                                {filteredFiles.length > 0 ? (
                                    filteredFiles.map((f, idx) => {
                                        const isActive = selectedFile === f.filename;
                                        const age = formatRelativeAge(f.captured_ts ?? f.mtime, t);
                                        return (
                                            <div
                                                key={f.filename}
                                                className={`group rounded-lg border p-2.5 transition-all cursor-pointer ${
                                                    isActive
                                                        ? 'border-lime-500 bg-lime-500/10'
                                                        : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 hover:border-lime-500/50'
                                                }`}
                                                onClick={() => loadArchive(f.filename, { resetPage: true })}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <FileText size={13} className={isActive ? 'text-lime-500' : 'text-neutral-400'} />
                                                            <span className="text-xs font-black text-neutral-900 dark:text-white truncate">
                                                                {f.username}
                                                            </span>
                                                            {f.country_code !== '-' && (
                                                                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono text-[10px] font-bold">
                                                                    +{f.country_code}
                                                                </span>
                                                            )}
                                                            {(age.isRecent || idx === 0) && (
                                                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-500 dark:text-emerald-400 text-[9px] font-black uppercase">
                                                                    {age.label}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                                                            {f.filename}
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                                            <span>{f.captured_at}</span>
                                                            <span>•</span>
                                                            <span className="text-lime-600 dark:text-lime-400 font-bold">
                                                                {f.row_count.toLocaleString()} {t('kontak', 'contacts')}
                                                            </span>
                                                            <span>•</span>
                                                            <span>{formatBytes(f.size_bytes)}</span>
                                                        </div>
                                                    </div>

                                                    <div
                                                        className="flex items-center gap-1 flex-shrink-0"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <a
                                                            href={route('v3rnet.api.extractor-archives.download', { file: f.filename })}
                                                            title={t('Download .txt asli', 'Download raw .txt')}
                                                            className="p-1.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
                                                        >
                                                            <Download size={12} />
                                                        </a>
                                                        <button
                                                            type="button"
                                                            disabled={deletingFile === f.filename}
                                                            onClick={() => handleDeleteFile(f.filename)}
                                                            title={t('Hapus arsip', 'Delete archive')}
                                                            className="p-1.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-red-500 hover:text-white transition-colors disabled:opacity-50"
                                                        >
                                                            <Trash2 size={12} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })
                                ) : (
                                    <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
                                        {t('Tidak ada file arsip pada filter tanggal ini.', 'No archive files match this date filter.')}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Right: Sniper Intelligence & Extractor Table Viewer */}
                    <div
                        className={`${
                            folderCollapsed ? 'lg:col-span-12' : 'lg:col-span-8 xl:col-span-9'
                        } space-y-3`}
                    >
                        {/* KPI Summary Strip */}
                        {activeMeta && (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setGachaFilter(gachaFilter === 'FRESH' ? 'ALL' : 'FRESH');
                                        setPage(1);
                                    }}
                                    className={`text-left rounded-xl border p-3 transition-all ${
                                        gachaFilter === 'FRESH'
                                            ? 'border-emerald-500 bg-emerald-500/15'
                                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-emerald-500/50'
                                    }`}
                                >
                                    <div className="text-[10px] font-black uppercase tracking-wider text-emerald-500 flex items-center gap-1">
                                        <Sparkles size={12} />
                                        {t('Fresh Belum Gacha', 'Fresh Untouched')}
                                    </div>
                                    <div className="text-xl font-black font-mono text-neutral-900 dark:text-white mt-0.5">
                                        {freshCount.toLocaleString()}
                                    </div>
                                    <div className="text-[10px] text-neutral-500 font-mono">
                                        {t('Klik untuk filter Fresh saja', 'Click to filter Fresh only')}
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setGachaFilter(gachaFilter === 'ANY_TOUCHED' ? 'ALL' : 'ANY_TOUCHED');
                                        setPage(1);
                                    }}
                                    className={`text-left rounded-xl border p-3 transition-all ${
                                        gachaFilter === 'ANY_TOUCHED' ||
                                        gachaFilter === 'OTP_SUCCESS' ||
                                        gachaFilter === 'TRIED_NO_OTP' ||
                                        gachaFilter === 'INVALID_STOCK'
                                            ? 'border-amber-500 bg-amber-500/15'
                                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-amber-500/50'
                                    }`}
                                >
                                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1">
                                        <Zap size={12} />
                                        {t('Pernah Gacha V3RNET', 'Already Gacha in V3RNET')}
                                    </div>
                                    <div className="text-xl font-black font-mono text-neutral-900 dark:text-white mt-0.5">
                                        {gachaTriedCount.toLocaleString()}
                                    </div>
                                    <div className="text-[10px] text-neutral-500 font-mono">
                                        {gachaSuccessCount.toLocaleString()} {t('sudah tembus OTP', 'already got OTP')}
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setTrackerFilter(trackerFilter === 'TG_MATCH' ? 'ALL' : 'TG_MATCH');
                                        setRowSort('tracker_tg_hits');
                                        setPage(1);
                                    }}
                                    className={`text-left rounded-xl border p-3 transition-all ${
                                        trackerFilter === 'TG_MATCH' || trackerFilter === 'ANY_MATCH' || trackerFilter === 'LIVE_MATCH'
                                            ? 'border-lime-500 bg-lime-500/15'
                                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-lime-500/50'
                                    }`}
                                >
                                    <div className="text-[10px] font-black uppercase tracking-wider text-lime-500 flex items-center gap-1">
                                        <Radar size={12} />
                                        {t('Match Prefix Tracker', 'Prefix Tracker Match')}
                                    </div>
                                    <div className="text-xl font-black font-mono text-neutral-900 dark:text-white mt-0.5">
                                        {trackerTgMatchCount.toLocaleString()}{' '}
                                        <span className="text-xs font-bold text-neutral-400">/ {trackerAnyMatchCount.toLocaleString()}</span>
                                    </div>
                                    <div className="text-[10px] text-neutral-500 font-mono">
                                        {matchedPrefixes.length} {t('prefix aktif cocok', 'tracked prefixes matched')}
                                    </div>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setTierFilter(tierFilter === 'PREMIUM' ? 'ALL' : 'PREMIUM');
                                        setPage(1);
                                    }}
                                    className={`text-left rounded-xl border p-3 transition-all ${
                                        tierFilter === 'PREMIUM'
                                            ? 'border-yellow-400 bg-yellow-500/15'
                                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-yellow-400/50'
                                    }`}
                                >
                                    <div className="text-[10px] font-black uppercase tracking-wider text-yellow-500 flex items-center gap-1">
                                        <Crown size={12} />
                                        {t('Akun Premium / Total Unik', 'Premium / Total Unique')}
                                    </div>
                                    <div className="text-xl font-black font-mono text-neutral-900 dark:text-white mt-0.5">
                                        {premiumCount.toLocaleString()}{' '}
                                        <span className="text-xs font-bold text-neutral-400">/ {rows.length.toLocaleString()}</span>
                                    </div>
                                    <div className="text-[10px] text-neutral-500 font-mono">
                                        {rawRowsScanned > rows.length
                                            ? `${rawRowsScanned.toLocaleString()} ${t('baris sebelum dedup', 'raw rows scanned')}`
                                            : `${regularCount.toLocaleString()} ${t('akun biasa', 'regular accounts')}`}
                                    </div>
                                </button>
                            </div>
                        )}

                        {/* Menu Negara Kontak (Bendera + Nama Negara seperti Prefix Tracker — Klik untuk Filter) */}
                        {activeMeta && contactCountries.length > 0 && (
                            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400">
                                        {t(
                                            `Menu Negara Kontak (${contactCountries.length} Negara — Klik untuk Filter)`,
                                            `Contact Countries Menu (${contactCountries.length} Countries — Click to Filter)`
                                        )}
                                    </span>
                                    <div className="flex items-center gap-2">
                                        {contactCountryFilter !== 'ALL' && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setContactCountryFilter('ALL');
                                                    setPage(1);
                                                }}
                                                className="text-[10px] font-black uppercase text-lime-500 hover:underline"
                                            >
                                                {t('Reset Negara', 'Clear Country')} (+{contactCountryFilter})
                                            </button>
                                        )}
                                        {contactCountries.length > 8 && (
                                            <button
                                                type="button"
                                                onClick={() => setShowAllCountries((prev) => !prev)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-neutral-100 dark:bg-neutral-800 text-[10px] font-black uppercase text-neutral-600 dark:text-neutral-300 hover:text-lime-500 transition-colors"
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
                                                                `Semua Negara (${contactCountries.length})`,
                                                                `All Countries (${contactCountries.length})`
                                                            )}
                                                        </span>
                                                        <ChevronDown size={12} />
                                                    </>
                                                )}
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {visibleCountryCards.map((cc) => {
                                        const active = contactCountryFilter === cc.code;
                                        return (
                                            <button
                                                key={cc.code}
                                                type="button"
                                                onClick={() => {
                                                    setContactCountryFilter(active ? 'ALL' : cc.code);
                                                    setPage(1);
                                                }}
                                                className={`p-2.5 rounded-lg border text-left transition-all ${
                                                    active
                                                        ? 'bg-lime-500/15 border-lime-500 text-neutral-900 dark:text-white shadow-sm shadow-lime-500/10'
                                                        : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/40'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-1.5">
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        <CountryFlag
                                                            iso={cc.iso}
                                                            country={cc.country}
                                                            className="w-4 h-3 rounded-[2px] flex-shrink-0"
                                                        />
                                                        <span className="text-xs font-black truncate">
                                                            {cc.country}
                                                        </span>
                                                    </div>
                                                    <span className="text-[10px] font-mono font-black text-lime-500">
                                                        {cc.percent}%
                                                    </span>
                                                </div>
                                                <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-neutral-400">
                                                    <span className="font-mono">+{cc.code}</span>
                                                    <span className="font-mono text-emerald-400">
                                                        {cc.count.toLocaleString()} ({cc.freshCount.toLocaleString()} fresh)
                                                    </span>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Main Card */}
                        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
                            {/* Top Control Header */}
                            <div className="p-3.5 border-b border-neutral-200 dark:border-neutral-800 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-sm font-black text-neutral-900 dark:text-white truncate">
                                                {activeMeta
                                                    ? activeMeta.filename === ALL_LATEST_KEY
                                                        ? mergedScopeTitle
                                                        : activeMeta.filename
                                                    : t('Pilih file dari folder', 'Select a file from the folder')}
                                            </span>
                                            {activeMeta && (
                                                <span className="px-2 py-0.5 rounded bg-lime-500/15 text-lime-600 dark:text-lime-400 font-mono text-[11px] font-black">
                                                    {filteredRows.length.toLocaleString()} / {rows.length.toLocaleString()}{' '}
                                                    {t('kontak ditampilkan', 'contacts shown')}
                                                </span>
                                            )}
                                        </div>
                                        {activeMeta && (
                                            <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-0.5">
                                                User: <strong className="text-neutral-800 dark:text-neutral-200">{activeMeta.username}</strong> •{' '}
                                                {activeMeta.captured_at}
                                            </div>
                                        )}
                                    </div>

                                    {activeMeta && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden text-[10px] font-black">
                                                <button
                                                    type="button"
                                                    onClick={() => setCopyDelimiter('newline')}
                                                    className={`px-2 py-1.5 ${
                                                        copyDelimiter === 'newline'
                                                            ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                                                    }`}
                                                >
                                                    {t('Baris', 'Lines')}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setCopyDelimiter('comma')}
                                                    className={`px-2 py-1.5 ${
                                                        copyDelimiter === 'comma'
                                                            ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                                                    }`}
                                                >
                                                    {t('Koma (,)', 'Comma (,)')}
                                                </button>
                                            </div>

                                            <button
                                                type="button"
                                                disabled={filteredValidPhones.length === 0}
                                                onClick={() =>
                                                    handleCopy(
                                                        formattedCopyPhones,
                                                        'copy-filtered-phones',
                                                        filteredValidPhones.map((r) => r.phone_digits)
                                                    )
                                                }
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-neutral-100 dark:bg-neutral-800 hover:bg-lime-500 hover:text-neutral-950 transition-colors disabled:opacity-40"
                                            >
                                                {copiedKey === 'copy-filtered-phones' ? <Check size={13} /> : <Copy size={13} />}
                                                {copiedKey === 'copy-filtered-phones'
                                                    ? t('Tersalin!', 'Copied!')
                                                    : `${t('Salin Nomor', 'Copy Numbers')} (${filteredValidPhones.length.toLocaleString()})`}
                                            </button>

                                            <button
                                                type="button"
                                                disabled={filteredRows.length === 0}
                                                onClick={handleExportFilteredTxt}
                                                title={t('Export hasil filter saat ini ke .txt (format AmbilNomor)', 'Export filtered rows to .txt')}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black bg-lime-500 text-neutral-950 hover:bg-lime-400 transition-colors disabled:opacity-40"
                                            >
                                                <FileDown size={13} />
                                                {t('Export Filter .TXT', 'Export Filter .TXT')}
                                            </button>

                                            {activeMeta.filename !== ALL_LATEST_KEY && (
                                                <a
                                                    href={route('v3rnet.api.extractor-archives.download', { file: activeMeta.filename })}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                                                >
                                                    <Download size={13} />
                                                    Raw
                                                </a>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Active Filter Clarity Banner so Admin immediately sees when filters narrow X / Total */}
                                {activeMeta && activeFilterCount > 0 && (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs">
                                        <span className="inline-flex items-center gap-1.5 font-bold text-amber-600 dark:text-amber-400">
                                            <Filter size={13} />
                                            {t(
                                                `Filter aktif (${activeFilterCount} kriteria) menyaring ${filteredRows.length.toLocaleString()} dari ${rows.length.toLocaleString()} total kontak.`,
                                                `Active filters (${activeFilterCount}) showing ${filteredRows.length.toLocaleString()} of ${rows.length.toLocaleString()} total contacts.`
                                            )}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={resetAllSniperFilters}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500 text-neutral-950 font-black text-[11px] hover:bg-amber-400 transition-colors"
                                        >
                                            <RotateCcw size={11} />
                                            {t(`Tampilkan Semua (${rows.length.toLocaleString()})`, `Show All (${rows.length.toLocaleString()})`)}
                                        </button>
                                    </div>
                                )}

                                {/* Sniper Quick Presets */}
                                {activeMeta && (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-neutral-400 mr-1">
                                            <Target size={12} className="text-lime-500" />
                                            Preset:
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('OLDEST_FRESH')}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500 hover:text-neutral-950 transition-colors"
                                        >
                                            <Target size={11} />
                                            <span>{t('Sniper Akun Tua + Inaktif + Fresh', 'Oldest ID + Inactive + Fresh')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('TRACKER_TG_FRESH')}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-black bg-lime-500/15 text-lime-700 dark:text-lime-400 border border-lime-500/30 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
                                        >
                                            <Radar size={11} />
                                            <span>{t('Match Prefix Tracker TG + Fresh', 'Prefix Tracker TG + Fresh')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('TARGET_9D_1_5')}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-black bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500 hover:text-neutral-950 transition-colors"
                                        >
                                            <Layers size={11} />
                                            <span>{t('9 Digit (ID Awal 1-5) + Fresh', '9 Digits (ID 1-5) + Fresh')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('PREMIUM_FRESH')}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-400 hover:text-neutral-950 transition-colors"
                                        >
                                            <Crown size={11} />
                                            <span>{t('Premium + Fresh', 'Premium + Fresh')}</span>
                                        </button>
                                    </div>
                                )}

                                {/* Matched Prefix Tracker Chips Box */}
                                {activeMeta && matchedPrefixes.length > 0 && (
                                    <div className="rounded-lg border border-lime-500/25 bg-lime-500/[0.05] p-2.5 space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5 text-[11px] font-black text-lime-700 dark:text-lime-400">
                                                <Radar size={13} />
                                                {t(
                                                    `Prefix Tersedia di Prefix Tracker (${matchedPrefixes.length} prefix cocok):`,
                                                    `Available in Prefix Tracker (${matchedPrefixes.length} matched prefixes):`
                                                )}
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                {specificPrefix !== 'ALL' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setSpecificPrefix('ALL');
                                                            setPage(1);
                                                        }}
                                                        className="px-2 py-0.5 rounded text-[10px] font-bold bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200"
                                                    >
                                                        {t('Semua Prefix', 'All Prefixes')}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(matchedPrefixesCommaString, 'copy-matched-prefixes')}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-black bg-lime-500 text-neutral-950 hover:bg-lime-400 transition-colors"
                                                >
                                                    {copiedKey === 'copy-matched-prefixes' ? <Check size={11} /> : <Copy size={11} />}
                                                    {copiedKey === 'copy-matched-prefixes'
                                                        ? t('Tersalin!', 'Copied!')
                                                        : t('Salin Semua Prefix Cocok (,)', 'Copy Matched Prefixes (,)')}
                                                </button>
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                            {matchedPrefixes.map((mp) => {
                                                const active = specificPrefix === mp.digits;
                                                return (
                                                    <button
                                                        key={mp.digits}
                                                        type="button"
                                                        onClick={() => {
                                                            setSpecificPrefix(active ? 'ALL' : mp.digits);
                                                            setPage(1);
                                                        }}
                                                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md font-mono text-[10px] font-black transition-all border ${
                                                            active
                                                                ? 'bg-lime-500 text-neutral-950 border-lime-500'
                                                                : mp.has_telegram
                                                                ? 'bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 border-lime-500/40 hover:border-lime-500'
                                                                : 'bg-white dark:bg-neutral-900 text-neutral-500 border-neutral-200 dark:border-neutral-800 hover:border-neutral-400'
                                                        }`}
                                                        title={`${mp.country} • ${mp.operator} • Services: ${mp.services.join(', ')}`}
                                                    >
                                                        {mp.is_live && (
                                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                                        )}
                                                        <span>{mp.prefix}</span>
                                                        <span className={active ? 'text-neutral-900' : 'text-lime-500'}>
                                                            ({mp.match_count})
                                                        </span>
                                                        {mp.has_telegram && (
                                                            <span
                                                                className={`px-1 rounded text-[9px] ${
                                                                    active
                                                                        ? 'bg-neutral-950/20 text-neutral-950'
                                                                        : 'bg-sky-500/15 text-sky-500'
                                                                }`}
                                                            >
                                                                TG:{mp.telegram_hits}
                                                            </span>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {/* Interactive ID Digit Distribution Pills */}
                                {activeMeta && digitDistribution.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[10px] font-black uppercase tracking-wider text-neutral-400 mr-1">
                                            {t('Digit ID:', 'ID Digits:')}
                                        </span>
                                        {digitDistribution.map((dd) => {
                                            const exactKey = `EXACT_${dd.digits}` as DigitFilter;
                                            const isSupportedExact = dd.digits >= 5 && dd.digits <= 10;
                                            const isActive = isSupportedExact && digitFilter === exactKey;
                                            return (
                                                <button
                                                    key={dd.digits}
                                                    type="button"
                                                    onClick={() => {
                                                        if (isSupportedExact) {
                                                            setDigitFilter(isActive ? 'ALL' : exactKey);
                                                        } else if (dd.digits <= 7) {
                                                            setDigitFilter(digitFilter === 'LE_7' ? 'ALL' : 'LE_7');
                                                        }
                                                        setPage(1);
                                                    }}
                                                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-black transition-all ${
                                                        isActive
                                                            ? 'bg-lime-500 text-neutral-950'
                                                            : dd.digits <= 8
                                                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-500/25'
                                                            : dd.digits === 9
                                                            ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/25'
                                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                    }`}
                                                >
                                                    {dd.digits}D ({dd.count.toLocaleString()})
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Search + Multi-Dimensional Filter Grid */}
                                {activeMeta && (
                                    <div className="space-y-2">
                                        <div className="flex flex-col md:flex-row gap-2">
                                            <div className="relative flex-1">
                                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                                                <input
                                                    type="text"
                                                    value={rowSearch}
                                                    onChange={(e) => {
                                                        setRowSearch(e.target.value);
                                                        setPage(1);
                                                    }}
                                                    placeholder={t(
                                                        'Cari nomor, prefix (+22507), @username, User ID, nama, last seen...',
                                                        'Search phone, prefix (+22507), @username, User ID, name, last seen...'
                                                    )}
                                                    className="w-full pl-8 pr-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                                                />
                                            </div>

                                            <select
                                                value={rowSort}
                                                onChange={(e) => {
                                                    setRowSort(e.target.value as RowSortOption);
                                                    setPage(1);
                                                }}
                                                className="px-3 py-2 rounded-lg bg-neutral-900 dark:bg-neutral-800 border border-neutral-700 text-xs font-black text-lime-400 outline-none"
                                            >
                                                <option value="id_asc">{t('Urut: Digit ID Paling Dikit / Tertua', 'Sort: Fewest ID Digits / Oldest')}</option>
                                                <option value="last_seen_oldest">{t('Urut: Last Seen Terlama (Long time ago)', 'Sort: Oldest Last Seen')}</option>
                                                <option value="tracker_tg_hits">{t('Urut: Prefix Tracker Hit TELEGRAM', 'Sort: Prefix Tracker TG Hits')}</option>
                                                <option value="tracker_all_hits">{t('Urut: Prefix Tracker Live & Total Hit', 'Sort: Prefix Tracker Total Hits')}</option>
                                                <option value="fresh_id_asc">{t('Urut: Fresh Belum Gacha + ID Terkecil', 'Sort: Fresh First + Smallest ID')}</option>
                                                <option value="premium_first">{t('Urut: Premium Dulu + ID Terkecil', 'Sort: Premium First + Smallest ID')}</option>
                                                <option value="last_seen_newest">{t('Urut: Last Seen Terbaru (Online)', 'Sort: Newest Last Seen')}</option>
                                                <option value="id_desc">{t('Urut: Digit ID Terbanyak', 'Sort: Largest ID')}</option>
                                                <option value="phone_asc">{t('Urut: Nomor / Prefix (A-Z)', 'Sort: Phone / Prefix (A-Z)')}</option>
                                                <option value="no_asc">{t('Urut: Baris Asli File', 'Sort: Original File Order')}</option>
                                            </select>
                                        </div>

                                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                                            <select
                                                value={trackerFilter}
                                                onChange={(e) => {
                                                    setTrackerFilter(e.target.value as TrackerFilter);
                                                    setPage(1);
                                                }}
                                                className="px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                            >
                                                <option value="ALL">{t('Prefix Tracker: Semua', 'Prefix Tracker: All')}</option>
                                                <option value="TG_MATCH">{t('Ada di Tracker (TELEGRAM)', 'In Tracker (TELEGRAM)')}</option>
                                                <option value="ANY_MATCH">{t('Ada di Tracker (Semua)', 'In Tracker (Any)')}</option>
                                                <option value="LIVE_MATCH">{t('Prefix Sedang LIVE', 'Prefix Currently LIVE')}</option>
                                                <option value="NO_MATCH">{t('Tidak Ada di Tracker', 'Not in Tracker')}</option>
                                            </select>

                                            <select
                                                value={gachaFilter}
                                                onChange={(e) => {
                                                    setGachaFilter(e.target.value as GachaFilter);
                                                    setPage(1);
                                                }}
                                                className="px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                            >
                                                <option value="ALL">{t('Status Gacha: Semua', 'Gacha Status: All')}</option>
                                                <option value="FRESH">{t('Fresh (Belum Pernah Gacha)', 'Fresh (Never Gacha)')}</option>
                                                <option value="NOT_COPIED_ADMIN">{t('Belum Disalin Admin', 'Not Copied by Admin')}</option>
                                                <option value="TRIED_NO_OTP">{t('Pernah Gacha (Belum OTP)', 'Tried (No OTP Yet)')}</option>
                                                <option value="INVALID_STOCK">{t('Pernah Gacha (Invalid / Out of Stock)', 'Tried (Invalid / Out of Stock)')}</option>
                                                <option value="OTP_SUCCESS">{t('Sudah Pernah Tembus OTP', 'Already Got OTP')}</option>
                                                <option value="ANY_TOUCHED">{t('Semua Pernah Gacha', 'Any Gacha History')}</option>
                                            </select>

                                            <select
                                                value={lastSeenFilter}
                                                onChange={(e) => {
                                                    setLastSeenFilter(e.target.value as LastSeenFilter);
                                                    setPage(1);
                                                }}
                                                className="px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                            >
                                                <option value="ALL">{t('Last Seen: Semua', 'Last Seen: All')}</option>
                                                <option value="LONG_TIME_AGO">Long time ago</option>
                                                <option value="INACTIVE_ALL">{t('Inaktif (Long + Month)', 'Inactive (Long + Month)')}</option>
                                                <option value="WITHIN_MONTH">Within a month</option>
                                                <option value="WITHIN_WEEK">Within a week</option>
                                                <option value="RECENTLY">Recently</option>
                                                <option value="ONLINE">Online</option>
                                            </select>

                                            <select
                                                value={digitFilter}
                                                onChange={(e) => {
                                                    setDigitFilter(e.target.value as DigitFilter);
                                                    setPage(1);
                                                }}
                                                className="px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                            >
                                                <option value="ALL">{t('Digit ID: Semua', 'ID Digits: All')}</option>
                                                <option value="LE_7">{t('<= 7 Digit (Ultra Tua)', '<= 7 Digits (Ultra Old)')}</option>
                                                <option value="LE_8">{t('<= 8 Digit (Akun Tua)', '<= 8 Digits (Old)')}</option>
                                                <option value="LE_9">{t('<= 9 Digit', '<= 9 Digits')}</option>
                                                <option value="EXACT_7">{t('Tepat 7 Digit', 'Exact 7 Digits')}</option>
                                                <option value="EXACT_8">{t('Tepat 8 Digit', 'Exact 8 Digits')}</option>
                                                <option value="EXACT_9">{t('Tepat 9 Digit', 'Exact 9 Digits')}</option>
                                                <option value="EXACT_10">{t('Tepat 10 Digit', 'Exact 10 Digits')}</option>
                                            </select>

                                            <select
                                                value={idLeadFilter}
                                                onChange={(e) => {
                                                    setIdLeadFilter(e.target.value as IdLeadFilter);
                                                    setPage(1);
                                                }}
                                                className="px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                            >
                                                <option value="ALL">{t('Awalan ID: Semua', 'ID First Digit: All')}</option>
                                                <option value="LEAD_1_5">{t('ID Awal 1 - 5', 'ID Starts 1 - 5')}</option>
                                                <option value="LEAD_1_3">{t('ID Awal 1 - 3 (Tua)', 'ID Starts 1 - 3 (Old)')}</option>
                                                <option value="1">ID Awal 1</option>
                                                <option value="2">ID Awal 2</option>
                                                <option value="3">ID Awal 3</option>
                                                <option value="4">ID Awal 4</option>
                                                <option value="5">ID Awal 5</option>
                                                <option value="6_PLUS">{t('ID Awal 6 - 9', 'ID Starts 6 - 9')}</option>
                                            </select>

                                            <select
                                                value={contactCountryFilter}
                                                onChange={(e) => {
                                                    setContactCountryFilter(e.target.value);
                                                    setPage(1);
                                                }}
                                                className="px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-200 outline-none"
                                            >
                                                <option value="ALL">
                                                    {t(`Negara Kontak: Semua (${contactCountries.length})`, `Contact Country: All (${contactCountries.length})`)}
                                                </option>
                                                {contactCountries.map((cc) => (
                                                    <option key={cc.code} value={cc.code}>
                                                        {cc.country} (+{cc.code}) — {cc.count.toLocaleString()}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        {/* Secondary Quick Pills: Tier, Username, Mutual */}
                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                {(['ALL', 'PREMIUM', 'REGULAR'] as const).map((tier) => (
                                                    <button
                                                        key={tier}
                                                        type="button"
                                                        onClick={() => {
                                                            setTierFilter(tier);
                                                            setPage(1);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
                                                            tierFilter === tier
                                                                ? 'bg-lime-500 text-neutral-950'
                                                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                        }`}
                                                    >
                                                        {tier === 'ALL'
                                                            ? t('Semua Tier', 'All Tiers')
                                                            : tier === 'PREMIUM'
                                                            ? 'Premium'
                                                            : t('Biasa', 'Regular')}
                                                    </button>
                                                ))}

                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setUsernameFilter(usernameFilter === 'HAS_USERNAME' ? 'ALL' : 'HAS_USERNAME');
                                                        setPage(1);
                                                    }}
                                                    className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
                                                        usernameFilter === 'HAS_USERNAME'
                                                            ? 'bg-cyan-500 text-neutral-950'
                                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                    }`}
                                                >
                                                    @ {t('Ada Username', 'Has Username')}
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setMutualFilter(mutualFilter === 'MUTUAL' ? 'ALL' : 'MUTUAL');
                                                        setPage(1);
                                                    }}
                                                    className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
                                                        mutualFilter === 'MUTUAL'
                                                            ? 'bg-purple-500 text-white'
                                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                    }`}
                                                >
                                                    MUTUAL
                                                </button>
                                            </div>

                                            {copiedPhones.size > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const empty = new Set<string>();
                                                        setCopiedPhones(empty);
                                                        saveCopiedPhonesSet(empty);
                                                    }}
                                                    className="text-[10px] font-mono text-neutral-400 hover:text-red-400 transition-colors"
                                                >
                                                    {t(`Reset tanda disalin (${copiedPhones.size})`, `Clear copied marks (${copiedPhones.size})`)}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Table Body */}
                            {loadingView ? (
                                <div className="py-16 flex items-center justify-center gap-2 text-xs font-bold text-neutral-500">
                                    <Loader2 size={16} className="animate-spin text-lime-500" />
                                    {t('Memuat & mencocokkan arsip (Turbo Cache)...', 'Loading & matching archives (Turbo Cache)...')}
                                </div>
                            ) : viewError ? (
                                <div className="py-14 text-center text-xs font-bold text-red-400">{viewError}</div>
                            ) : pagedRows.length > 0 ? (
                                <>
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left border-collapse">
                                            <thead>
                                                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/60 text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                                    <th className="py-2.5 px-3 w-10">No.</th>
                                                    <th className="py-2.5 px-3">{t('Nomor HP & Prefix Tracker', 'Phone & Prefix Tracker')}</th>
                                                    <th className="py-2.5 px-3">{t('Status Gacha V3RNET', 'V3RNET Gacha Status')}</th>
                                                    <th className="py-2.5 px-3">{t('ID • Digit • Tier', 'ID • Digits • Tier')}</th>
                                                    <th className="py-2.5 px-3">Username</th>
                                                    <th className="py-2.5 px-3">Last Seen</th>
                                                    <th className="py-2.5 px-3 text-right">{t('Aksi', 'Action')}</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-xs">
                                                {pagedRows.map((row) => {
                                                    const isCopiedLocal = Boolean(row.phone_digits && copiedPhones.has(row.phone_digits));
                                                    const gStatus = row.gacha?.status || 'never';
                                                    const tm = row.tracker_match;

                                                    return (
                                                        <tr
                                                            key={`${row.source_file || 'f'}-${row.user_id}-${row.no}`}
                                                            className={
                                                                row.is_premium
                                                                    ? 'bg-gradient-to-r from-amber-500/[0.11] via-yellow-500/[0.04] to-transparent border-l-4 border-l-amber-400 hover:from-amber-500/[0.18] transition-colors'
                                                                    : isCopiedLocal
                                                                    ? 'bg-neutral-100/60 dark:bg-neutral-950/50 opacity-75 hover:opacity-100 transition-opacity'
                                                                    : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors'
                                                            }
                                                        >
                                                            <td className="py-2.5 px-3 font-mono font-bold text-neutral-500">
                                                                {row.no}
                                                            </td>

                                                            {/* Phone + Prefix Tracker Match */}
                                                            <td className="py-2.5 px-3">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <span
                                                                        className={`font-mono font-black ${
                                                                            row.is_premium
                                                                                ? 'text-amber-500 dark:text-amber-400'
                                                                                : 'text-neutral-900 dark:text-white'
                                                                        }`}
                                                                    >
                                                                        {row.phone}
                                                                    </span>
                                                                    {isCopiedLocal && (
                                                                        <span className="px-1.5 py-0.2 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-500 font-mono text-[9px] font-bold">
                                                                            {t('DISALIN', 'COPIED')}
                                                                        </span>
                                                                    )}
                                                                </div>

                                                                {tm ? (
                                                                    <div className="flex flex-wrap items-center gap-1 mt-1">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setSpecificPrefix(
                                                                                    specificPrefix === tm.digits ? 'ALL' : tm.digits
                                                                                );
                                                                                setPage(1);
                                                                            }}
                                                                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9px] font-black border ${
                                                                                tm.has_telegram
                                                                                    ? 'bg-lime-500/15 text-lime-600 dark:text-lime-400 border-lime-500/30'
                                                                                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border-neutral-300 dark:border-neutral-700'
                                                                            }`}
                                                                            title={`${tm.country} • ${tm.operator}`}
                                                                        >
                                                                            {tm.is_live && (
                                                                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                                                            )}
                                                                            <span>{tm.prefix}</span>
                                                                            {tm.has_telegram ? (
                                                                                <span>• TG {tm.telegram_hits}h</span>
                                                                            ) : (
                                                                                <span>• {tm.services[0] || 'Hit'} ({tm.total_hits})</span>
                                                                            )}
                                                                        </button>
                                                                        <span className="text-[10px] text-neutral-400 truncate max-w-[140px]">
                                                                            {tm.country}
                                                                        </span>
                                                                    </div>
                                                                ) : (
                                                                    selectedFile === ALL_LATEST_KEY &&
                                                                    row.source_user && (
                                                                        <div className="text-[9px] font-mono text-neutral-400 mt-0.5">
                                                                            {row.source_user} • {(row.source_captured_at || '').slice(0, 10)}
                                                                        </div>
                                                                    )
                                                                )}
                                                            </td>

                                                            {/* V3RNET Gacha Status */}
                                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                                {gStatus === 'never' ? (
                                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-mono text-[10px] font-black">
                                                                        <Sparkles size={10} />
                                                                        FRESH
                                                                    </span>
                                                                ) : gStatus === 'success' ? (
                                                                    <div>
                                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30 font-mono text-[10px] font-black">
                                                                            <Check size={10} />
                                                                            SUDAH OTP ({row.gacha.success_count}x)
                                                                        </span>
                                                                        {(row.gacha.last_user || row.gacha.last_at) && (
                                                                            <div className="text-[9px] font-mono text-neutral-400 mt-0.5">
                                                                                {row.gacha.last_user || '-'} • {row.gacha.last_at || ''}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ) : gStatus === 'pending' ? (
                                                                    <div>
                                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-500 border border-cyan-500/30 font-mono text-[10px] font-black">
                                                                            STANDBY ({row.gacha.count}x)
                                                                        </span>
                                                                        {row.gacha.last_user && (
                                                                            <div className="text-[9px] font-mono text-neutral-400 mt-0.5">
                                                                                by {row.gacha.last_user}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ) : gStatus === 'invalid_stock' ? (
                                                                    <div>
                                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-500 dark:text-rose-400 border border-rose-500/30 font-mono text-[10px] font-black">
                                                                            <AlertCircle size={10} />
                                                                            {row.gacha.reason === 'out_of_stock'
                                                                                ? `${t('PERNAH GACHA • STOK KOSONG', 'TRIED • OUT OF STOCK')} (${row.gacha.count}x)`
                                                                                : `${t('PERNAH GACHA • INVALID', 'TRIED • INVALID')} (${row.gacha.count}x)`}
                                                                        </span>
                                                                        {(row.gacha.last_user || row.gacha.last_at) && (
                                                                            <div className="text-[9px] font-mono text-neutral-400 mt-0.5">
                                                                                {row.gacha.last_user || '-'} • {row.gacha.last_at || ''}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ) : (
                                                                    <div>
                                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-mono text-[10px] font-black">
                                                                            <RefreshCw size={10} />
                                                                            PERNAH GACHA ({row.gacha.count}x)
                                                                        </span>
                                                                        {(row.gacha.last_user || row.gacha.last_at) && (
                                                                            <div className="text-[9px] font-mono text-neutral-400 mt-0.5">
                                                                                {row.gacha.last_user || '-'} • {row.gacha.last_at || ''}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </td>

                                                            {/* ID • Digits • Tier */}
                                                            <td className="py-2.5 px-3">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <span className="font-mono text-[11px] font-bold text-neutral-700 dark:text-neutral-200">
                                                                        {row.user_id}
                                                                    </span>
                                                                    {row.id_digits > 0 && (
                                                                        <span
                                                                            className={`px-1.5 py-0.2 rounded font-mono text-[9px] font-black ${
                                                                                row.id_digits <= 8
                                                                                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40'
                                                                                    : row.id_digits === 9
                                                                                    ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400'
                                                                                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                                                                            }`}
                                                                        >
                                                                            {row.id_digits}D
                                                                        </span>
                                                                    )}
                                                                    {row.is_premium ? (
                                                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 text-neutral-950 text-[9px] font-black uppercase">
                                                                            <Crown size={9} />
                                                                            PREM
                                                                        </span>
                                                                    ) : null}
                                                                </div>
                                                                <div className="flex items-center gap-1.5 text-[10px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                                                                    <span className="truncate max-w-[150px]">{row.name}</span>
                                                                    {row.mutual_status === 'MUTUAL' && (
                                                                        <span className="px-1 rounded bg-purple-500/15 text-purple-400 font-mono text-[9px] font-bold">
                                                                            MUTUAL
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>

                                                            {/* Username */}
                                                            <td className="py-2.5 px-3 font-mono">
                                                                <span
                                                                    className={
                                                                        row.username !== '-'
                                                                            ? 'text-cyan-500 dark:text-cyan-400 font-bold'
                                                                            : 'text-neutral-400'
                                                                    }
                                                                >
                                                                    {row.username}
                                                                </span>
                                                            </td>

                                                            {/* Last Seen */}
                                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                                <span
                                                                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                                                                        row.last_seen === 'Online'
                                                                            ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                                                                            : row.last_seen === 'Long time ago'
                                                                            ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                                                                            : row.last_seen === 'Within a month'
                                                                            ? 'bg-orange-500/15 text-orange-400 border border-orange-500/30'
                                                                            : row.last_seen === 'Recently'
                                                                            ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                                            : 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                                    }`}
                                                                >
                                                                    {row.last_seen}
                                                                </span>
                                                            </td>

                                                            {/* Actions: Gacha in Get Number + Copy */}
                                                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                                                <div className="inline-flex items-center gap-1">
                                                                    {row.phone && row.phone !== '-' && (
                                                                        <Link
                                                                            href={route('get-number', { range: row.phone })}
                                                                            onClick={() => {
                                                                                if (row.phone_digits) {
                                                                                    markPhonesCopied([row.phone_digits]);
                                                                                }
                                                                            }}
                                                                            title={t(
                                                                                'Lempar ke Ambil Nomor (posisi halaman ini tetap tersimpan saat kembali)',
                                                                                'Open in Get Number (this page position stays saved when you return)'
                                                                            )}
                                                                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-lime-500/15 text-lime-600 dark:text-lime-400 hover:bg-lime-500 hover:text-neutral-950 font-black text-[10px] transition-colors"
                                                                        >
                                                                            <Zap size={11} />
                                                                            Gacha
                                                                        </Link>
                                                                    )}

                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            handleCopy(
                                                                                row.phone !== '-' ? row.phone : row.username,
                                                                                `row-${row.source_file || ''}-${row.no}`,
                                                                                row.phone_digits ? [row.phone_digits] : undefined
                                                                            )
                                                                        }
                                                                        className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
                                                                        title={t('Salin nomor', 'Copy number')}
                                                                    >
                                                                        {copiedKey === `row-${row.source_file || ''}-${row.no}` ? (
                                                                            <Check size={12} className="text-lime-500" />
                                                                        ) : (
                                                                            <Copy size={12} />
                                                                        )}
                                                                    </button>
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>

                                    {totalPages > 1 && (
                                        <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                                            <span className="font-mono text-neutral-500">
                                                {t('Halaman', 'Page')} <strong>{safePage}</strong> / {totalPages} ({filteredRows.length.toLocaleString()}{' '}
                                                {t('baris cocok', 'matching rows')})
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    disabled={safePage <= 1}
                                                    onClick={() => setPage(1)}
                                                    className="px-2 py-1 rounded-md bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] disabled:opacity-40"
                                                >
                                                    « First
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={safePage <= 1}
                                                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                                                    className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 disabled:opacity-40"
                                                >
                                                    <ChevronLeft size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={safePage >= totalPages}
                                                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                                    className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 disabled:opacity-40"
                                                >
                                                    <ChevronRight size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={safePage >= totalPages}
                                                    onClick={() => setPage(totalPages)}
                                                    className="px-2 py-1 rounded-md bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] disabled:opacity-40"
                                                >
                                                    Last »
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="py-16 text-center text-xs text-neutral-500 dark:text-neutral-400">
                                    {rows.length > 0
                                        ? t(
                                              'Tidak ada kontak yang cocok dengan filter sniper saat ini. Klik Tampilkan Semua di atas untuk reset filter.',
                                              'No contacts match the current sniper filters. Click Show All above to reset filters.'
                                          )
                                        : t('Tidak ada data untuk ditampilkan.', 'No data to display.')}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </AuthenticatedLayout>
    );
}
