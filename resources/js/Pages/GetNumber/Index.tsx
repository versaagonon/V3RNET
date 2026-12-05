import { useState, useEffect, useMemo, useRef, FormEventHandler } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, usePage } from '@inertiajs/react';
import axios from 'axios';
import { useLang } from '@/lib/i18n';
import {
    AlertCircle,
    Check,
    CheckCircle2,
    Clock,
    Copy,
    Inbox,
    Loader2,
    Phone,
    RefreshCw,
    Search,
    Sparkles,
    Trash2,
    XCircle,
    Zap,
} from 'lucide-react';

type NumberStatus = 'SUCCESS' | 'PENDING' | 'FAILED';
type StatusFilter = 'ALL' | NumberStatus;

interface ProvisionedNumber {
    id: string;
    copy: string;
    country: string;
    full_number: string;
    iso?: string;
    number: string;
    operator: string;
    status: 'pending' | 'success' | 'failed';
    error_reason?: string;
    range_used: string;
    requested_at: string;
    requested_ts: number;
    otp_records?: OtpItem[];
    baseline_otp_keys?: string[];
}

interface OtpItem {
    nid: string;
    number: string;
    otp: string;
    extracted_code: string | null;
    country: string;
    operator: string;
    created_at: string;
}

interface UnifiedNumberRow {
    id: string;
    digits: string;
    display_number: string;
    copy_value: string;
    country: string;
    operator: string;
    range_used?: string;
    status: NumberStatus;
    error_reason?: string;
    timestamp: string;
    otp_records: OtpItem[];
    is_local_queue: boolean;
}

const QUEUE_STORAGE_KEY = 'v3rnet_number_queue_v1';
const OTP_STORAGE_KEY = 'v3rnet_otp_history_v1';
const CLEARED_OTP_STORAGE_KEY = 'v3rnet_cleared_otp_keys_v1';
const SEEN_OTP_STORAGE_KEY = 'v3rnet_seen_otp_keys_v1';

function isRecentOtpTimestamp(val?: string, maxMinutes = 10): boolean {
    if (!val) return false;
    const base = val.includes('T') ? val : val.replace(' ', 'T');
    const localMs = Date.parse(base);
    const utcMs = Date.parse(base.endsWith('Z') ? base : `${base}Z`);
    const nowMs = Date.now();
    const maxDiff = maxMinutes * 60 * 1000;
    const localFresh = !Number.isNaN(localMs) && Math.abs(nowMs - localMs) <= maxDiff;
    const utcFresh = !Number.isNaN(utcMs) && Math.abs(nowMs - utcMs) <= maxDiff;
    return localFresh || utcFresh;
}

function normalizeDigits(val: string): string {
    return (val || '').replace(/\D/g, '');
}

function otpRecordKey(o: OtpItem): string {
    const nid = (o.nid || '').trim();
    if (nid) return `nid:${nid}`;
    return `num:${normalizeDigits(o.number)}|code:${o.extracted_code || o.otp}`;
}

function otpContentKey(o: OtpItem): string {
    const digits = normalizeDigits(o.number);
    const code = (o.extracted_code || o.otp || '').trim();
    return `${digits}|${code}`;
}

function parseOtpTimeMs(val?: string): number {
    if (!val) return 0;
    const normalized = val.includes('T') ? val : val.replace(' ', 'T');
    const ts = Date.parse(normalized);
    return Number.isNaN(ts) ? 0 : ts;
}

function mergeOtpLists(incoming: OtpItem[], existing: OtpItem[]): OtpItem[] {
    const byKey = new Map<string, OtpItem>();
    const seenContent = new Set<string>();
    [...incoming, ...existing].forEach((item) => {
        if (!item || !normalizeDigits(item.number)) return;
        const k = otpRecordKey(item);
        const ck = otpContentKey(item);
        if (!byKey.has(k) && !seenContent.has(ck)) {
            byKey.set(k, item);
            seenContent.add(ck);
        }
    });
    return Array.from(byKey.values())
        .sort((a, b) => {
            const diff = parseOtpTimeMs(b.created_at) - parseOtpTimeMs(a.created_at);
            if (diff !== 0) return diff;
            return (b.created_at || '').localeCompare(a.created_at || '');
        })
        .slice(0, 300);
}

function numbersMatch(digitsA: string, digitsB: string): boolean {
    if (!digitsA || !digitsB) return false;
    if (digitsA === digitsB) return true;
    if (digitsA.length >= 8 && digitsB.length >= 8) {
        return digitsA.endsWith(digitsB.slice(-8)) || digitsB.endsWith(digitsA.slice(-8));
    }
    return false;
}

export default function GetNumberIndex() {
    const { prefillRange, initialOtps } = usePage().props as any;
    const { t } = useLang();

    const [inputMode, setInputMode] = useState<'single' | 'bulk'>('single');
    const [rangeInput, setRangeInput] = useState<string>(prefillRange || '');
    const [bulkInput, setBulkInput] = useState<string>('');
    const [bulkDelayMs, setBulkDelayMs] = useState<number>(500);
    const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
    const [isNational, setIsNational] = useState<boolean>(false);
    const [removePlus, setRemovePlus] = useState<boolean>(false);
    const [provisioning, setProvisioning] = useState<boolean>(false);
    const [provError, setProvError] = useState<string>('');

    const [queue, setQueue] = useState<ProvisionedNumber[]>(() => {
        if (typeof window === 'undefined') return [];
        try {
            const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    const [clearedOtpKeys, setClearedOtpKeys] = useState<string[]>(() => {
        if (typeof window === 'undefined') return [];
        try {
            const raw = localStorage.getItem(CLEARED_OTP_STORAGE_KEY);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    const clearedOtpSet = useMemo(() => new Set(clearedOtpKeys), [clearedOtpKeys]);
    const clearedOtpSetRef = useRef<Set<string>>(clearedOtpSet);
    useEffect(() => {
        clearedOtpSetRef.current = clearedOtpSet;
    }, [clearedOtpSet]);

    const [seenOtpKeys, setSeenOtpKeys] = useState<string[]>(() => {
        if (typeof window === 'undefined') return [];
        try {
            const raw = localStorage.getItem(SEEN_OTP_STORAGE_KEY);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    const seenOtpSet = useMemo(() => new Set(seenOtpKeys), [seenOtpKeys]);
    const [freshArrivedKeys, setFreshArrivedKeys] = useState<string[]>([]);
    const freshArrivedSet = useMemo(() => new Set(freshArrivedKeys), [freshArrivedKeys]);

    useEffect(() => {
        try {
            localStorage.setItem(SEEN_OTP_STORAGE_KEY, JSON.stringify(seenOtpKeys.slice(-1500)));
        } catch {
            // Ignore storage quota errors
        }
    }, [seenOtpKeys]);

    const markOtpAsSeen = (o: OtpItem) => {
        const rk = otpRecordKey(o);
        const ck = otpContentKey(o);
        setSeenOtpKeys((prev) => {
            if (prev.includes(rk) && prev.includes(ck)) return prev;
            const next = new Set(prev);
            next.add(rk);
            next.add(ck);
            return Array.from(next).slice(-1500);
        });
    };

    const [otps, setOtps] = useState<OtpItem[]>(() => {
        const seed: OtpItem[] = Array.isArray(initialOtps?.otps) ? initialOtps.otps : [];
        if (typeof window === 'undefined') return seed;
        try {
            const raw = localStorage.getItem(OTP_STORAGE_KEY);
            const stored: OtpItem[] = raw ? JSON.parse(raw) : [];
            const rawCleared = localStorage.getItem(CLEARED_OTP_STORAGE_KEY);
            const clearedSet = new Set<string>(rawCleared ? JSON.parse(rawCleared) : []);
            return mergeOtpLists(seed, Array.isArray(stored) ? stored : []).filter(
                (o) => !clearedSet.has(otpRecordKey(o)) && !clearedSet.has(otpContentKey(o))
            );
        } catch {
            return seed;
        }
    });
    const [otpFetchedAt, setOtpFetchedAt] = useState<string>(initialOtps?.fetched_at || '');
    const [otpPolling, setOtpPolling] = useState<boolean>(false);
    const [otpCooldown, setOtpCooldown] = useState<number>(4);
    const [otpSearch, setOtpSearch] = useState<string>('');
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
    const [copiedKey, setCopiedKey] = useState<string>('');

    useEffect(() => {
        try {
            localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue.slice(0, 200)));
        } catch {
            // Ignore storage quota errors
        }
    }, [queue]);

    useEffect(() => {
        try {
            localStorage.setItem(OTP_STORAGE_KEY, JSON.stringify(otps.slice(0, 300)));
        } catch {
            // Ignore storage quota errors
        }
    }, [otps]);

    useEffect(() => {
        try {
            localStorage.setItem(CLEARED_OTP_STORAGE_KEY, JSON.stringify(clearedOtpKeys.slice(-1500)));
        } catch {
            // Ignore storage quota errors
        }
    }, [clearedOtpKeys]);

    // Lock queue entries to 'success' permanently once OTP arrives so >20m timeout never overrides them
    useEffect(() => {
        if (otps.length === 0 || queue.length === 0) return;
        setQueue((prev) => {
            let changed = false;
            const next = prev.map((q) => {
                const qDigits = normalizeDigits(q.full_number || q.number);
                if (!qDigits) return q;
                const baselineSet = new Set(q.baseline_otp_keys || []);
                const liveMatches = otps.filter(
                    (o) =>
                        numbersMatch(qDigits, normalizeDigits(o.number)) &&
                        !baselineSet.has(otpRecordKey(o)) &&
                        !baselineSet.has(otpContentKey(o))
                );
                if (liveMatches.length === 0) return q;
                const combined = mergeOtpLists(liveMatches, q.otp_records || []);
                if (q.status !== 'success' || combined.length !== (q.otp_records?.length || 0)) {
                    changed = true;
                    return {
                        ...q,
                        status: 'success' as const,
                        error_reason: undefined,
                        otp_records: combined,
                    };
                }
                return q;
            });
            return changed ? next : prev;
        });
    }, [otps, queue.length]);

    const handleCopy = (val: string, key: string) => {
        navigator.clipboard?.writeText(val);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(''), 1500);
    };

    const pollOtps = async () => {
        setOtpPolling(true);
        try {
            const resp = await axios.get(route('v3rnet.api.otps'));
            if (Array.isArray(resp.data?.otps)) {
                const activeCleared = clearedOtpSetRef.current;
                const freshOnly = (resp.data.otps as OtpItem[]).filter(
                    (o) => !activeCleared.has(otpRecordKey(o)) && !activeCleared.has(otpContentKey(o))
                );
                setOtps((prev) => {
                    const prevKeys = new Set(prev.flatMap((p) => [otpRecordKey(p), otpContentKey(p)]));
                    const newlyArrived = freshOnly.filter(
                        (o) => !prevKeys.has(otpRecordKey(o)) && !prevKeys.has(otpContentKey(o))
                    );
                    if (newlyArrived.length > 0) {
                        setFreshArrivedKeys((fk) => {
                            const next = new Set(fk);
                            newlyArrived.forEach((o) => {
                                next.add(otpRecordKey(o));
                                next.add(otpContentKey(o));
                            });
                            return Array.from(next).slice(-500);
                        });
                    }
                    return mergeOtpLists(freshOnly, prev);
                });
                setOtpFetchedAt(resp.data.fetched_at || '');
            }
        } catch {
            // Silent retry next cycle
        } finally {
            setOtpPolling(false);
            setOtpCooldown(4);
        }
    };

    useEffect(() => {
        const tmr = setInterval(() => {
            setOtpCooldown((prev) => {
                if (prev <= 1) {
                    pollOtps();
                    return 4;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(tmr);
    }, []);

    const parseBulkRanges = (raw: string): string[] => {
        const seen = new Set<string>();
        const out: string[] = [];
        raw.split(/[\r\n,;]+/).forEach((part) => {
            const trimmed = part.trim();
            if (!trimmed || trimmed.startsWith('#')) return;
            const firstCol = trimmed.split('|')[0].trim();
            const cleaned = firstCol.replace(/\s+/g, '').replace(/[^0-9+Xx]/g, '');
            if (!cleaned) return;
            const key = cleaned.replace(/^\+/, '').toUpperCase();
            if (seen.has(key)) return;
            seen.add(key);
            out.push(cleaned);
        });
        return out;
    };

    const isRateLimitResponse = (status?: number, msg?: string): boolean => {
        if (status === 429) return true;
        const m = (msg || '').toLowerCase();
        return m.includes('too many') || m.includes('rate limit') || m.includes('throttle') || m.includes('429');
    };

    const provisionSingleRange = async (cleanRange: string, baselineKeys: string[]): Promise<boolean> => {
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const resp = await axios.post(route('v3rnet.api.getnum'), {
                    range: cleanRange,
                    is_national: isNational,
                    remove_plus: removePlus,
                });
                const d = resp.data?.data;
                if (resp.data?.ok && d) {
                    setQueue((prev) => [
                        {
                            id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                            copy: d.copy || d.number || d.full_number,
                            country: d.country || 'Unknown',
                            full_number: d.full_number || d.number || '',
                            iso: d.iso || '',
                            number: d.number || d.copy || '',
                            operator: d.operator || 'Unknown',
                            status: 'pending',
                            range_used: cleanRange,
                            requested_at: new Date().toLocaleTimeString(),
                            requested_ts: Date.now(),
                            baseline_otp_keys: baselineKeys,
                        },
                        ...prev,
                    ]);
                    return true;
                }
                const msg = resp.data?.message || t('Gagal mengambil nomor.', 'Failed to request number.');
                const apiStatus = Number(resp.data?.status || 0);
                if (attempt < maxAttempts && isRateLimitResponse(apiStatus, msg)) {
                    await new Promise((r) => setTimeout(r, 2000 * attempt));
                    continue;
                }
                if (inputMode === 'single') setProvError(msg);
                setQueue((prev) => [
                    {
                        id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        copy: cleanRange,
                        country: t('Gagal Ambil Nomor', 'Request Failed'),
                        full_number: cleanRange,
                        number: cleanRange,
                        operator: t('Rute Tidak Tersedia', 'Route Unavailable'),
                        status: 'failed',
                        error_reason: msg,
                        range_used: cleanRange,
                        requested_at: new Date().toLocaleTimeString(),
                        requested_ts: Date.now(),
                        baseline_otp_keys: baselineKeys,
                    },
                    ...prev,
                ]);
                return false;
            } catch (err: any) {
                const httpStatus = Number(err?.response?.status || 0);
                const msg =
                    err?.response?.data?.message ||
                    err?.message ||
                    t('Stok kosong atau prefix tidak valid.', 'Out of stock or invalid prefix.');
                if (attempt < maxAttempts && isRateLimitResponse(httpStatus, msg)) {
                    await new Promise((r) => setTimeout(r, 2000 * attempt));
                    continue;
                }
                if (inputMode === 'single') setProvError(msg);
                setQueue((prev) => [
                    {
                        id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        copy: cleanRange,
                        country: t('Gagal Ambil Nomor', 'Request Failed'),
                        full_number: cleanRange,
                        number: cleanRange,
                        operator: t('Rute Tidak Tersedia', 'Route Unavailable'),
                        status: 'failed',
                        error_reason: msg,
                        range_used: cleanRange,
                        requested_at: new Date().toLocaleTimeString(),
                        requested_ts: Date.now(),
                        baseline_otp_keys: baselineKeys,
                    },
                    ...prev,
                ]);
                return false;
            }
        }
        return false;
    };

    const handleProvision: FormEventHandler = async (e) => {
        e.preventDefault();
        setProvError('');
        const baselineKeys = otps.flatMap((o) => [otpRecordKey(o), otpContentKey(o)]);

        if (inputMode === 'single') {
            const cleanRange = rangeInput.trim();
            if (!cleanRange) return;
            setProvisioning(true);
            try {
                await provisionSingleRange(cleanRange, baselineKeys);
            } finally {
                setProvisioning(false);
            }
            return;
        }

        const targets = parseBulkRanges(bulkInput);
        if (targets.length === 0) {
            setProvError(t('Masukkan minimal 1 prefix/nomor pada mode Bulk.', 'Enter at least 1 prefix/number in Bulk mode.'));
            return;
        }

        setProvisioning(true);
        setBulkProgress({ done: 0, total: targets.length });
        let okCount = 0;
        try {
            for (let i = 0; i < targets.length; i++) {
                const ok = await provisionSingleRange(targets[i], baselineKeys);
                if (ok) okCount++;
                setBulkProgress({ done: i + 1, total: targets.length });
                if (i < targets.length - 1 && bulkDelayMs > 0) {
                    await new Promise((r) => setTimeout(r, bulkDelayMs));
                }
            }
            if (okCount === 0) {
                setProvError(t(`Semua ${targets.length} target gagal diambil.`, `All ${targets.length} targets failed.`));
            }
        } finally {
            setProvisioning(false);
            setBulkProgress(null);
        }
    };

    const markQueueItemFailed = (id: string) => {
        setQueue((prev) =>
            prev.map((item) =>
                item.id === id
                    ? {
                          ...item,
                          status: 'failed',
                          error_reason: item.error_reason || t('Ditandai gagal / waktu habis', 'Marked as failed / timeout'),
                      }
                    : item
            )
        );
    };

    const removeQueueItem = (id: string) => {
        setQueue((prev) => prev.filter((item) => item.id !== id));
    };

    const handleClearAllHistory = () => {
        const keysToHide = new Set<string>(clearedOtpKeys);
        otps.forEach((o) => {
            keysToHide.add(otpRecordKey(o));
            keysToHide.add(otpContentKey(o));
        });
        queue.forEach((q) => {
            (q.otp_records || []).forEach((o) => {
                keysToHide.add(otpRecordKey(o));
                keysToHide.add(otpContentKey(o));
            });
        });
        const initialList: OtpItem[] = Array.isArray(initialOtps?.otps) ? initialOtps.otps : [];
        initialList.forEach((o) => {
            keysToHide.add(otpRecordKey(o));
            keysToHide.add(otpContentKey(o));
        });
        setClearedOtpKeys(Array.from(keysToHide).slice(-1500));
        setQueue([]);
        setOtps([]);
        try {
            localStorage.removeItem(QUEUE_STORAGE_KEY);
            localStorage.removeItem(OTP_STORAGE_KEY);
        } catch {
            // Ignore storage errors
        }
    };

    const unifiedRows = useMemo<UnifiedNumberRow[]>(() => {
        const seenDigits = new Set<string>();
        const rows: UnifiedNumberRow[] = [];

        queue.forEach((q) => {
            const digits = normalizeDigits(q.full_number || q.number);
            const baselineSet = new Set(q.baseline_otp_keys || []);
            const liveMatched = digits
                ? otps.filter(
                      (o) =>
                          numbersMatch(digits, normalizeDigits(o.number)) &&
                          !baselineSet.has(otpRecordKey(o)) &&
                          !baselineSet.has(otpContentKey(o))
                  )
                : [];
            const matchedOtps = mergeOtpLists(liveMatched, q.otp_records || []);
            if (digits) seenDigits.add(digits);

            const hasSuccess = matchedOtps.length > 0 || q.status === 'success';
            const isTimedOut = q.status === 'pending' && !hasSuccess && Date.now() - q.requested_ts > 20 * 60 * 1000;
            const resolvedStatus: NumberStatus = hasSuccess
                ? 'SUCCESS'
                : q.status === 'failed' || isTimedOut
                ? 'FAILED'
                : 'PENDING';

            rows.push({
                id: q.id,
                digits,
                display_number: q.status === 'failed' ? q.range_used : `+${(q.number || q.full_number).replace(/^\+/, '')}`,
                copy_value: q.copy || q.number,
                country: q.country,
                operator: q.operator,
                range_used: q.range_used,
                status: resolvedStatus,
                error_reason: hasSuccess
                    ? undefined
                    : q.error_reason || (isTimedOut ? t('Waktu tunggu OTP habis (>20 menit)', 'OTP Timeout (>20m)') : undefined),
                timestamp: matchedOtps[0]?.created_at || q.requested_at,
                otp_records: matchedOtps,
                is_local_queue: true,
            });
        });

        const orphanByDigits = new Map<string, OtpItem[]>();
        otps.forEach((o) => {
            if (clearedOtpSet.has(otpRecordKey(o)) || clearedOtpSet.has(otpContentKey(o))) return;
            const oDigits = normalizeDigits(o.number);
            if (!oDigits) return;
            for (const qDigits of seenDigits) {
                if (numbersMatch(qDigits, oDigits)) return;
            }
            const existingList = orphanByDigits.get(oDigits) || [];
            existingList.push(o);
            orphanByDigits.set(oDigits, existingList);
        });

        orphanByDigits.forEach((list, digits) => {
            const dedupedList = mergeOtpLists(list, []);
            const first = dedupedList[0];
            if (!first) return;
            rows.push({
                id: `api-${digits}`,
                digits,
                display_number: `+${digits}`,
                copy_value: `+${digits}`,
                country: first.country,
                operator: first.operator,
                status: 'SUCCESS',
                timestamp: first.created_at,
                otp_records: dedupedList,
                is_local_queue: false,
            });
        });

        return rows;
    }, [queue, otps, t]);

    const statusCounts = useMemo(() => {
        const counts = { ALL: unifiedRows.length, SUCCESS: 0, PENDING: 0, FAILED: 0 };
        unifiedRows.forEach((r) => {
            counts[r.status]++;
        });
        return counts;
    }, [unifiedRows]);

    const filteredRows = useMemo(() => {
        const q = otpSearch.trim().toLowerCase();
        return unifiedRows.filter((row) => {
            if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
            if (!q) return true;
            const inOtp = row.otp_records.some(
                (o) => o.otp.toLowerCase().includes(q) || o.nid.toLowerCase().includes(q)
            );
            return (
                inOtp ||
                row.display_number.toLowerCase().includes(q) ||
                row.country.toLowerCase().includes(q) ||
                row.operator.toLowerCase().includes(q) ||
                (row.range_used || '').toLowerCase().includes(q)
            );
        });
    }, [unifiedRows, statusFilter, otpSearch]);

    const filterButtons: { key: StatusFilter; label: string; activeClass: string; badgeClass: string }[] = [
        {
            key: 'ALL',
            label: t('SEMUA', 'ALL'),
            activeClass: 'bg-lime-500 text-neutral-950 border-lime-500',
            badgeClass: 'bg-neutral-950/20 text-neutral-950',
        },
        {
            key: 'SUCCESS',
            label: t('BERHASIL', 'SUCCESS'),
            activeClass: 'bg-emerald-500 text-neutral-950 border-emerald-500',
            badgeClass: 'bg-neutral-950/20 text-neutral-950',
        },
        {
            key: 'PENDING',
            label: t('MENUNGGU', 'PENDING'),
            activeClass: 'bg-amber-500 text-neutral-950 border-amber-500',
            badgeClass: 'bg-neutral-950/20 text-neutral-950',
        },
        {
            key: 'FAILED',
            label: t('GAGAL', 'FAILED'),
            activeClass: 'bg-red-500 text-white border-red-500',
            badgeClass: 'bg-black/25 text-white',
        },
    ];

    return (
        <AuthenticatedLayout
            header={
                <div>
                    <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">
                        {t('MESIN NOMOR VIRTUAL & OTP REAL-TIME', 'REAL-TIME VIRTUAL NUMBER & OTP ENGINE')}
                    </span>
                    <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
                        {t('AMBIL', 'GET')} <span className="text-lime-500">{t('NOMOR', 'NUMBER')}</span>
                    </h2>
                </div>
            }
        >
            <Head title={t('Ambil Nomor', 'Get Number')} />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Column: Request Number Form */}
                <div className="lg:col-span-5 space-y-6">
                    <form
                        onSubmit={handleProvision}
                        className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-5"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <Zap size={18} className="text-lime-500" />
                                <h3 className="text-base font-black uppercase tracking-tight">
                                    {t('Buat Nomor Virtual', 'Request Virtual Number')}
                                </h3>
                            </div>

                            <div className="inline-flex rounded-md bg-neutral-100 dark:bg-neutral-950 p-1 border border-neutral-200 dark:border-neutral-800">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setInputMode('single');
                                        setProvError('');
                                    }}
                                    className={`px-3 py-1 rounded text-[10px] font-black uppercase tracking-wider transition-all ${
                                        inputMode === 'single'
                                            ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                            : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                                    }`}
                                >
                                    {t('Tunggal', 'Single')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setInputMode('bulk');
                                        setProvError('');
                                    }}
                                    className={`px-3 py-1 rounded text-[10px] font-black uppercase tracking-wider transition-all ${
                                        inputMode === 'bulk'
                                            ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                            : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                                    }`}
                                >
                                    {t('Bulk Input', 'Bulk Input')}
                                </button>
                            </div>
                        </div>

                        {inputMode === 'single' ? (
                            <div>
                                <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-2">
                                    {t('Prefix / Range Tujuan', 'Target Prefix / Range')}
                                </label>
                                <input
                                    type="text"
                                    value={rangeInput}
                                    onChange={(e) => setRangeInput(e.target.value)}
                                    placeholder={t('Contoh: 22507XXX atau +4473845XXX', 'Example: 22507XXX or +4473845XXX')}
                                    className="w-full px-4 py-3.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-sm font-bold focus:ring-2 focus:ring-lime-500 outline-none"
                                    required
                                />
                            </div>
                        ) : (
                            <div>
                                <div className="flex items-center justify-between mb-2">
                                    <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                        {t('Daftar Prefix / Nomor (1 per baris atau pisah koma)', 'Prefix / Number List (1 per line or comma-separated)')}
                                    </label>
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded bg-lime-500/15 text-lime-500">
                                        {parseBulkRanges(bulkInput).length} {t('item', 'items')}
                                    </span>
                                </div>
                                <textarea
                                    rows={5}
                                    value={bulkInput}
                                    onChange={(e) => setBulkInput(e.target.value)}
                                    placeholder={t(
                                        'Contoh:\n+266666\n+374444\n+374555\natau +266666,+374444,+374555',
                                        'Example:\n+266666\n+374444\n+374555\nor +266666,+374444,+374555'
                                    )}
                                    className="w-full px-4 py-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-xs font-bold focus:ring-2 focus:ring-lime-500 outline-none resize-y"
                                    required
                                />
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                                    <span className="font-black uppercase tracking-wider text-neutral-500">
                                        {t('Jeda anti-limit per nomor:', 'Anti-limit delay per item:')}
                                    </span>
                                    <div className="inline-flex items-center gap-1">
                                        {[200, 500, 1000, 2000].map((ms) => (
                                            <button
                                                key={ms}
                                                type="button"
                                                onClick={() => setBulkDelayMs(ms)}
                                                className={`px-2 py-1 rounded font-black border transition-colors ${
                                                    bulkDelayMs === ms
                                                        ? 'bg-lime-500 text-neutral-950 border-lime-500'
                                                        : 'bg-neutral-100 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-400 hover:text-neutral-200'
                                                }`}
                                            >
                                                {ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-3">
                            <label className="flex items-center gap-2.5 p-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 cursor-pointer text-xs font-bold">
                                <input
                                    type="checkbox"
                                    checked={isNational}
                                    onChange={(e) => setIsNational(e.target.checked)}
                                    className="rounded text-lime-500 focus:ring-lime-500"
                                />
                                <span>{t('Format Lokal (Is National)', 'Is National')}</span>
                            </label>
                            <label className="flex items-center gap-2.5 p-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 cursor-pointer text-xs font-bold">
                                <input
                                    type="checkbox"
                                    checked={removePlus}
                                    onChange={(e) => setRemovePlus(e.target.checked)}
                                    className="rounded text-lime-500 focus:ring-lime-500"
                                />
                                <span>{t('Tanpa Tanda + (Remove Plus)', 'Remove Plus')}</span>
                            </label>
                        </div>

                        {provError && (
                            <div className="flex items-center gap-2 p-3 rounded-md bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-400">
                                <AlertCircle size={15} className="flex-shrink-0" />
                                <span>{provError}</span>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={provisioning}
                            className="w-full py-4 rounded-md bg-lime-500 hover:bg-lime-400 text-neutral-950 font-black text-xs uppercase tracking-[0.2em] flex items-center justify-center gap-2 transition-all shadow-lg shadow-lime-500/20"
                        >
                            {provisioning ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
                            {provisioning
                                ? bulkProgress
                                    ? t(
                                          `MEMPROSES ${bulkProgress.done}/${bulkProgress.total}...`,
                                          `PROCESSING ${bulkProgress.done}/${bulkProgress.total}...`
                                      )
                                    : t('MENGAMBIL NOMOR...', 'REQUESTING NUMBER...')
                                : inputMode === 'bulk'
                                ? t('AMBIL SEMUA NOMOR (BULK)', 'REQUEST ALL (BULK)')
                                : t('AMBIL NOMOR SEKARANG', 'GET NUMBER NOW')}
                        </button>
                    </form>
                </div>

                {/* Right Column: Live Number & OTP Queue */}
                <div className="lg:col-span-7 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 flex flex-col">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                        <div className="flex items-center gap-2.5">
                            <Inbox size={18} className="text-cyan-400" />
                            <div>
                                <h3 className="text-base font-black uppercase tracking-tight">
                                    {t('Antrean Nomor & Kotak OTP', 'Live Number & OTP Queue')}
                                </h3>
                                <p className="text-[11px] text-neutral-500 font-semibold">
                                    {otpFetchedAt
                                        ? `${t('Pembaruan otomatis', 'Auto update')} (${otpCooldown}s) • ${otpFetchedAt}`
                                        : t('Pembaruan otomatis aktif', 'Auto update active')}
                                </p>
                            </div>
                        </div>

                        <div className="relative w-full sm:w-64">
                            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500" />
                            <input
                                type="text"
                                value={otpSearch}
                                onChange={(e) => setOtpSearch(e.target.value)}
                                placeholder={t('Cari nomor atau kode OTP...', 'Filter number or OTP...')}
                                className="w-full pl-9 pr-3 py-2 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>
                    </div>

                    {/* Toolbar inside Live Number & OTP Queue: Fetch OTP on LEFT, Filter buttons aligned RIGHT */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 mb-5 pb-4 border-b border-neutral-200/70 dark:border-neutral-800">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={pollOtps}
                                disabled={otpPolling}
                                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[11px] font-black uppercase tracking-wider hover:border-lime-500/50 transition-colors"
                            >
                                <RefreshCw size={13} className={otpPolling ? 'animate-spin text-lime-500' : 'text-lime-500'} />
                                {t('Cek OTP', 'Fetch OTPs')}
                            </button>

                            {unifiedRows.length > 0 && (
                                <button
                                    type="button"
                                    onClick={handleClearAllHistory}
                                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md text-[10px] font-black uppercase tracking-wider text-neutral-400 hover:text-red-400 transition-colors"
                                    title={t('Hapus semua riwayat antrean & OTP', 'Clear all queue & OTP history')}
                                >
                                    <Trash2 size={12} />
                                    {t('Hapus Semua', 'Clear All')}
                                </button>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
                            {filterButtons.map((btn) => {
                                const isActive = statusFilter === btn.key;
                                return (
                                    <button
                                        key={btn.key}
                                        type="button"
                                        onClick={() => setStatusFilter(btn.key)}
                                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-[11px] font-black uppercase tracking-wider transition-all ${
                                            isActive
                                                ? btn.activeClass
                                                : 'bg-neutral-100 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-300 hover:border-lime-500/40'
                                        }`}
                                    >
                                        <span>{btn.label}</span>
                                        <span
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black ${
                                                isActive
                                                    ? btn.badgeClass
                                                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                                            }`}
                                        >
                                            {statusCounts[btn.key]}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1 flex-1">
                        {filteredRows.length > 0 ? (
                            filteredRows.map((row) => {
                                const badge =
                                    row.status === 'SUCCESS'
                                        ? {
                                              label: t('BERHASIL', 'SUCCESS'),
                                              cls: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400',
                                              icon: CheckCircle2,
                                          }
                                        : row.status === 'PENDING'
                                        ? {
                                              label: t('MENUNGGU', 'PENDING'),
                                              cls: 'bg-amber-500/15 border-amber-500/30 text-amber-400',
                                              icon: Clock,
                                          }
                                        : {
                                              label: t('GAGAL', 'FAILED'),
                                              cls: 'bg-red-500/15 border-red-500/30 text-red-400',
                                              icon: XCircle,
                                          };
                                const BadgeIcon = badge.icon;

                                return (
                                    <div
                                        key={row.id}
                                        className="p-4 sm:p-5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 hover:border-lime-500/40 transition-all"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                            <div className="flex items-center gap-2.5 flex-wrap">
                                                <Phone size={14} className="text-lime-500 flex-shrink-0" />
                                                <span className="font-mono text-sm font-black text-neutral-900 dark:text-white">
                                                    {row.display_number}
                                                </span>
                                                <span
                                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-black uppercase ${badge.cls}`}
                                                >
                                                    <BadgeIcon size={11} />
                                                    {badge.label}
                                                </span>
                                                <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[10px] font-black">
                                                    {row.country} • {row.operator}
                                                </span>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <span className="font-mono text-[10px] text-neutral-500">{row.timestamp}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(row.copy_value, `num-${row.id}`)}
                                                    className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-500 hover:text-lime-400 transition-colors"
                                                    title={t('Salin Nomor', 'Copy Number')}
                                                >
                                                    {copiedKey === `num-${row.id}` ? (
                                                        <Check size={12} className="text-lime-400" />
                                                    ) : (
                                                        <Copy size={12} />
                                                    )}
                                                </button>
                                                {row.is_local_queue && row.status === 'PENDING' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => markQueueItemFailed(row.id)}
                                                        className="px-2 py-1 rounded bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white text-[9px] font-black uppercase transition-colors"
                                                        title={t('Tandai Gagal', 'Mark Failed')}
                                                    >
                                                        {t('Gagal', 'Fail')}
                                                    </button>
                                                )}
                                                {row.is_local_queue && (
                                                    <button
                                                        type="button"
                                                        onClick={() => removeQueueItem(row.id)}
                                                        className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-400 hover:text-red-400 transition-colors"
                                                        title={t('Hapus Data', 'Remove Entry')}
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {row.otp_records.length > 0 ? (
                                            <div className="space-y-2 pt-2 border-t border-neutral-200/60 dark:border-neutral-800/70">
                                                {row.otp_records.map((o, idx) => {
                                                    const isNewest = idx === 0;
                                                    const hasMultiple = row.otp_records.length > 1;
                                                    const rk = otpRecordKey(o);
                                                    const ck = otpContentKey(o);
                                                    const isSeen = seenOtpSet.has(rk) || seenOtpSet.has(ck);
                                                    const isFreshUnread =
                                                        isNewest &&
                                                        !isSeen &&
                                                        (freshArrivedSet.has(rk) ||
                                                            freshArrivedSet.has(ck) ||
                                                            isRecentOtpTimestamp(o.created_at, 10));
                                                    const displayNid = (o.nid || '').replace(/^ZX_/i, 'V3R_');
                                                    return (
                                                        <div
                                                            key={`${o.nid}-${idx}`}
                                                            onClick={() => markOtpAsSeen(o)}
                                                            className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-all duration-200 ${
                                                                isFreshUnread
                                                                    ? 'bg-lime-500/[0.08] dark:bg-lime-500/[0.09] border-lime-500/50 hover:border-lime-400 hover:bg-lime-500/[0.15] hover:shadow-md hover:shadow-lime-500/15 cursor-pointer'
                                                                    : isNewest
                                                                    ? 'bg-neutral-50/80 dark:bg-neutral-900/60 border-neutral-200/80 dark:border-neutral-800'
                                                                    : 'bg-neutral-100/60 dark:bg-neutral-950/60 border-neutral-200/70 dark:border-neutral-800/70 opacity-75'
                                                            }`}
                                                        >
                                                            <div className="min-w-0 space-y-1">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    {isFreshUnread ? (
                                                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-lime-500/20 border border-lime-500/40 text-[9px] font-black uppercase tracking-wider text-lime-600 dark:text-lime-400">
                                                                            <span className="w-1.5 h-1.5 rounded-full bg-lime-500 animate-pulse" />
                                                                            {t('OTP BARU', 'NEW OTP')}
                                                                        </span>
                                                                    ) : isNewest ? (
                                                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-[9px] font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                                                                            {hasMultiple ? t('TERBARU • DIBACA', 'LATEST • READ') : t('DIBACA', 'READ')}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-800 text-[9px] font-black uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                                                                            {t('OTP LAMA', 'OLD OTP')}
                                                                        </span>
                                                                    )}
                                                                    {o.created_at && (
                                                                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-neutral-500 dark:text-neutral-400">
                                                                            <Clock size={10} />
                                                                            {o.created_at}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <p
                                                                    className={`text-xs font-mono break-all ${
                                                                        isFreshUnread
                                                                            ? 'text-neutral-900 dark:text-neutral-100 font-semibold'
                                                                            : isNewest
                                                                            ? 'text-neutral-700 dark:text-neutral-300'
                                                                            : 'text-neutral-500 dark:text-neutral-400'
                                                                    }`}
                                                                >
                                                                    {o.otp}
                                                                </p>
                                                                {displayNid && (
                                                                    <span className="block text-[10px] font-mono text-neutral-500">
                                                                        ID: {displayNid}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            {o.extracted_code && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        markOtpAsSeen(o);
                                                                        handleCopy(o.extracted_code!, `otp-${row.id}-${idx}`);
                                                                    }}
                                                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-mono text-xs font-black flex-shrink-0 transition-all ${
                                                                        isFreshUnread
                                                                            ? 'bg-gradient-to-r from-red-500 via-orange-500 to-amber-500 text-white shadow-md hover:brightness-110'
                                                                            : isNewest
                                                                            ? 'bg-neutral-800 dark:bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
                                                                            : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-700'
                                                                    }`}
                                                                    title={t('Salin Kode OTP', 'Copy OTP Code')}
                                                                >
                                                                    {o.extracted_code}
                                                                    {copiedKey === `otp-${row.id}-${idx}` ? <Check size={12} /> : <Copy size={12} />}
                                                                </button>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ) : row.status === 'PENDING' ? (
                                            <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-800/70 flex items-center gap-2 text-xs text-amber-400/90 font-mono">
                                                <Loader2 size={12} className="animate-spin" />
                                                <span>
                                                    {t(
                                                        `Menunggu SMS OTP masuk di range ${row.range_used || '-'}...`,
                                                        `Waiting for incoming SMS OTP on range ${row.range_used || '-'}...`
                                                    )}
                                                </span>
                                            </div>
                                        ) : (
                                            <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-800/70 flex items-center gap-2 text-xs text-red-400 font-mono">
                                                <AlertCircle size={12} />
                                                <span>
                                                    {row.error_reason ||
                                                        t('Gagal mengambil nomor / OTP tidak masuk.', 'Request failed / no OTP received.')}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        ) : (
                            <div className="py-16 text-center text-xs text-neutral-500">
                                {t('Belum ada data nomor pada filter ini.', 'No number records match this filter.')}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </AuthenticatedLayout>
    );
}
