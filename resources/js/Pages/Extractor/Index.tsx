import { FormEventHandler, useEffect, useMemo, useRef, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, usePage } from '@inertiajs/react';
import axios from 'axios';
import CountryFlag from '@/Components/CountryFlag';
import { useLang } from '@/lib/i18n';
import { resolvePhoneCountry } from '@/lib/phoneCountry';
import { patchExtractorJobInNavStore } from '@/lib/realtimeNav';
import {
    AlertTriangle,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Copy,
    Crown,
    Download,
    KeyRound,
    Loader2,
    Lock,
    Phone,
    Power,
    Search,
    Send,
    Sparkles,
    User as UserIcon,
} from 'lucide-react';

interface ScrapedRow {
    no: number;
    phone: string;
    digits: string;
    username: string;
    user_id: string;
    last_seen?: string;
    mutual_status?: string;
    name?: string;
    is_premium: boolean;
}

interface ScrapeProgress {
    status: 'auth' | 'running' | 'done' | 'error' | string;
    phase: string;
    total_groups: number;
    groups_done: number;
    current_group: string;
    total_found: number;
    premium_count: number;
    regular_count: number;
    error: string | null;
}

interface ExtractorJobState {
    job_id: string;
    phone: string;
    step: 'phone' | 'otp' | 'password' | 'scraping' | string;
    account?: {
        phone?: string;
        username?: string;
        name?: string;
    } | null;
    scrape: ScrapeProgress;
    rows: ScrapedRow[];
}

export default function ExtractorIndex() {
    const pageProps = usePage().props as unknown as {
        initialJob: ExtractorJobState | null;
    };
    const { t } = useLang();

    const [step, setStep] = useState<'phone' | 'otp' | 'password' | 'scraping'>(
        (pageProps.initialJob?.step as 'phone' | 'otp' | 'password' | 'scraping') || 'phone'
    );
    const [phone, setPhone] = useState<string>(pageProps.initialJob?.phone || '');
    const [otpCode, setOtpCode] = useState<string>('');
    const [password2FA, setPassword2FA] = useState<string>('');
    const [account, setAccount] = useState<ExtractorJobState['account']>(
        pageProps.initialJob?.account || null
    );
    const [scrape, setScrape] = useState<ScrapeProgress>(
        pageProps.initialJob?.scrape || {
            status: 'auth',
            phase: '',
            total_groups: 0,
            groups_done: 0,
            current_group: '',
            total_found: 0,
            premium_count: 0,
            regular_count: 0,
            error: null,
        }
    );
    const [rows, setRows] = useState<ScrapedRow[]>(pageProps.initialJob?.rows || []);

    const [submitting, setSubmitting] = useState<boolean>(false);
    const [errorMsg, setErrorMsg] = useState<string>('');
    const [statusNotice, setStatusNotice] = useState<string>('');
    const [copiedKey, setCopiedKey] = useState<string>('');
    const [filterTier, setFilterTier] = useState<'ALL' | 'PREMIUM' | 'REGULAR'>('ALL');
    const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
    const [showAllCountries, setShowAllCountries] = useState<boolean>(false);
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [finishModalOpen, setFinishModalOpen] = useState<boolean>(false);
    const [finishing, setFinishing] = useState<boolean>(false);
    const [downloading, setDownloading] = useState<boolean>(false);
    const [downloadBytes, setDownloadBytes] = useState<number>(0);
    const lastRowNoRef = useRef<number>(
        pageProps.initialJob?.rows?.length
            ? pageProps.initialJob.rows[pageProps.initialJob.rows.length - 1].no
            : 0
    );
    const seenRowKeysRef = useRef<Set<string>>(
        new Set(
            (pageProps.initialJob?.rows || []).map(
                (r: ScrapedRow) => `${r.user_id || ''}|${r.digits || r.phone || ''}`
            )
        )
    );
    const fetchInFlightRef = useRef<boolean>(false);

    const PAGE_SIZE = 100;

    const handleCopy = (val: string, key: string) => {
        navigator.clipboard.writeText(val);
        setCopiedKey(key);
        setTimeout(() => {
            setCopiedKey((prev) => (prev === key ? '' : prev));
        }, 1600);
    };

    // Keep Instant-Nav RAM Store synchronized with active Extractor job state across 0ms tab switches
    useEffect(() => {
        if (step === 'phone' && rows.length === 0 && !phone) {
            patchExtractorJobInNavStore(null);
            return;
        }
        patchExtractorJobInNavStore({
            job_id: pageProps.initialJob?.job_id || 'active',
            phone,
            step,
            account,
            scrape,
            rows,
        });
    }, [step, phone, account, scrape, rows]);

    // Non-blocking background check on mount if entered via 0ms Instant Nav while a server job was active
    useEffect(() => {
        if (pageProps.initialJob) return;
        let alive = true;
        axios
            .get(route('v3rnet.api.extractor.status'), { params: { after: 0 } })
            .then((resp) => {
                if (!alive || !resp.data?.active || !resp.data?.job) return;
                const job = resp.data.job as ExtractorJobState;
                setStep((job.step as any) || 'scraping');
                if (job.phone) setPhone(job.phone);
                if (job.account) setAccount(job.account);
                if (job.scrape) setScrape(job.scrape);
                if (Array.isArray(job.rows) && job.rows.length > 0) {
                    seenRowKeysRef.current = new Set(
                        job.rows.map((r) => `${r.user_id || ''}|${r.digits || r.phone || ''}`)
                    );
                    lastRowNoRef.current = job.rows[job.rows.length - 1].no;
                    setRows(job.rows);
                }
            })
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, []);

    // Real-time incremental polling while scraping is active (overlap-safe & strictly deduplicated)
    useEffect(() => {
        if (step !== 'scraping') return;
        if (scrape.status === 'done' || scrape.status === 'error') return;

        let active = true;
        const fetchStatus = async () => {
            if (fetchInFlightRef.current) return;
            fetchInFlightRef.current = true;
            try {
                const resp = await axios.get(route('v3rnet.api.extractor.status'), {
                    params: { after: lastRowNoRef.current },
                });
                if (!active) return;
                if (resp.data?.active && resp.data?.job) {
                    const job = resp.data.job as ExtractorJobState;
                    setScrape(job.scrape);
                    const incoming = Array.isArray(job.rows) ? job.rows : [];
                    if (incoming.length > 0) {
                        const freshUnique: ScrapedRow[] = [];
                        for (const item of incoming) {
                            const key = `${item.user_id || ''}|${item.digits || item.phone || ''}`;
                            if (seenRowKeysRef.current.has(key)) continue;
                            seenRowKeysRef.current.add(key);
                            freshUnique.push(item);
                        }
                        const maxNo = incoming[incoming.length - 1]?.no ?? lastRowNoRef.current;
                        if (maxNo > lastRowNoRef.current) {
                            lastRowNoRef.current = maxNo;
                        }
                        if (freshUnique.length > 0) {
                            setRows((prev) => [...prev, ...freshUnique]);
                        }
                    }
                    if (job.account) setAccount(job.account);
                }
            } catch {
                // Keep polling silently on transient network hiccups
            } finally {
                fetchInFlightRef.current = false;
            }
        };

        fetchStatus();
        const timer = setInterval(() => {
            fetchStatus();
        }, 1000);

        return () => {
            active = false;
            clearInterval(timer);
        };
    }, [step, scrape.status]);

    const handleSendCode: FormEventHandler = async (e) => {
        e.preventDefault();
        setErrorMsg('');
        setStatusNotice('');
        if (!phone.trim()) {
            setErrorMsg(t('Masukkan nomor HP Telegram terlebih dahulu.', 'Please enter a Telegram phone number.'));
            return;
        }
        setSubmitting(true);
        try {
            const resp = await axios.post(
                route('v3rnet.api.extractor.send-code'),
                { phone: phone.trim() },
                { timeout: 35000 }
            );
            if (resp.data?.ok) {
                const nextStep = resp.data.step === 'scraping' ? 'scraping' : 'otp';
                setStep(nextStep);
                setStatusNotice(resp.data.message || t('Kode OTP berhasil dikirim.', 'OTP code sent.'));
                if (nextStep === 'scraping') {
                    setScrape((prev) => ({ ...prev, status: 'running', phase: t('Memulai scrape...', 'Starting scrape...') }));
                }
            } else {
                setErrorMsg(resp.data?.message || t('Gagal mengirim kode OTP.', 'Failed to send OTP code.'));
            }
        } catch (err: any) {
            setErrorMsg(
                err?.code === 'ECONNABORTED'
                    ? t('Permintaan OTP timeout. Silakan coba klik Kirim Kode OTP lagi.', 'OTP request timed out. Please try again.')
                    : err?.response?.data?.message || t('Terjadi kesalahan saat mengirim OTP.', 'Failed to send OTP.')
            );
        } finally {
            setSubmitting(false);
        }
    };

    const handleVerify: FormEventHandler = async (e) => {
        e.preventDefault();
        setErrorMsg('');
        setStatusNotice('');
        if (step === 'otp' && !otpCode.trim()) {
            setErrorMsg(t('Masukkan kode OTP Telegram.', 'Please enter the Telegram OTP code.'));
            return;
        }
        if (step === 'password' && !password2FA) {
            setErrorMsg(t('Masukkan password 2FA Telegram.', 'Please enter your 2FA password.'));
            return;
        }
        setSubmitting(true);
        try {
            const resp = await axios.post(
                route('v3rnet.api.extractor.verify'),
                {
                    code: step === 'password' ? '' : otpCode.trim(),
                    password: password2FA,
                },
                { timeout: 35000 }
            );
            if (resp.data?.ok) {
                setStep('scraping');
                lastRowNoRef.current = 0;
                seenRowKeysRef.current.clear();
                fetchInFlightRef.current = false;
                setRows([]);
                setAccount(resp.data.account || null);
                setStatusNotice(resp.data.message || t('Berhasil login! Memulai proses scrape...', 'Authorized! Scraping started...'));
                setScrape((prev) => ({
                    ...prev,
                    status: 'running',
                    phase: t('Menghubungkan ke sesi Telegram...', 'Connecting to Telegram session...'),
                }));
            }
        } catch (err: any) {
            const data = err?.response?.data;
            if (data?.status === 'password_required') {
                setStep('password');
                setOtpCode('');
                setStatusNotice(data?.message || t('Akun membutuhkan password 2FA.', '2FA Password required.'));
            } else {
                setErrorMsg(data?.message || t('Verifikasi gagal.', 'Verification failed.'));
            }
        } finally {
            setSubmitting(false);
        }
    };

    const formatDownloadSize = (bytes: number): string => {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    };

    const handleDownload = async () => {
        if (downloading || rows.length === 0) return;
        setDownloading(true);
        setDownloadBytes(0);
        setErrorMsg('');
        try {
            const resp = await fetch(route('v3rnet.api.extractor.download'), {
                credentials: 'same-origin',
            });
            if (!resp.ok) {
                throw new Error(t('Gagal mengunduh file.', 'Failed to download file.'));
            }
            const disp = resp.headers.get('content-disposition') || '';
            const match = disp.match(/filename="?([^";]+)"?/i);
            const filename = match?.[1] || `v3rnet_scraper_${Date.now()}.txt`;

            const chunks: BlobPart[] = [];
            let received = 0;
            if (resp.body) {
                const reader = resp.body.getReader();
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (value) {
                        chunks.push(value);
                        received += value.byteLength;
                        setDownloadBytes(received);
                    }
                }
            } else {
                const blobFallback = await resp.blob();
                chunks.push(blobFallback);
                received = blobFallback.size;
                setDownloadBytes(received);
            }

            const blob = new Blob(chunks, { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2500);
            setStatusNotice(
                t(
                    `File ${filename} (${formatDownloadSize(received)}) berhasil diunduh.`,
                    `File ${filename} (${formatDownloadSize(received)}) downloaded.`
                )
            );
        } catch (err: any) {
            setErrorMsg(err?.message || t('Gagal mengunduh file.', 'Failed to download file.'));
        } finally {
            setDownloading(false);
        }
    };

    const handleFinishSession = async () => {
        setFinishing(true);
        try {
            await axios.post(route('v3rnet.api.extractor.finish'));
            setFinishModalOpen(false);
            setStep('phone');
            setPhone('');
            setOtpCode('');
            setPassword2FA('');
            setAccount(null);
            lastRowNoRef.current = 0;
            seenRowKeysRef.current.clear();
            fetchInFlightRef.current = false;
            setRows([]);
            setSelectedCountry('ALL');
            setCurrentPage(1);
            setScrape({
                status: 'auth',
                phase: '',
                total_groups: 0,
                groups_done: 0,
                current_group: '',
                total_found: 0,
                premium_count: 0,
                regular_count: 0,
                error: null,
            });
            setStatusNotice(t('Sesi dan seluruh data hasil scrape telah dihapus.', 'Session and scraped data cleared.'));
            setErrorMsg('');
        } catch (err: any) {
            setErrorMsg(err?.response?.data?.message || t('Gagal menghapus sesi.', 'Failed to clear session.'));
        } finally {
            setFinishing(false);
        }
    };

    const scrapedCountries = useMemo(() => {
        const map = new Map<
            string,
            { code: string; country: string; iso: string; count: number; premiumCount: number }
        >();
        for (const r of rows) {
            const info = resolvePhoneCountry(r.digits || r.phone);
            if (!info.code || info.code === '0') continue;
            const existing = map.get(info.code);
            if (existing) {
                existing.count += 1;
                if (r.is_premium) existing.premiumCount += 1;
            } else {
                map.set(info.code, {
                    code: info.code,
                    country: info.country,
                    iso: info.iso,
                    count: 1,
                    premiumCount: r.is_premium ? 1 : 0,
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

    const visibleCountries = useMemo(() => {
        if (showAllCountries || scrapedCountries.length <= 8) {
            return scrapedCountries;
        }
        return scrapedCountries.slice(0, 8);
    }, [scrapedCountries, showAllCountries]);

    const filteredRows = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return rows.filter((r) => {
            if (filterTier === 'PREMIUM' && !r.is_premium) return false;
            if (filterTier === 'REGULAR' && r.is_premium) return false;
            if (selectedCountry !== 'ALL') {
                const info = resolvePhoneCountry(r.digits || r.phone);
                if (info.code !== selectedCountry) return false;
            }
            if (!q) return true;
            return (
                r.phone.toLowerCase().includes(q) ||
                r.username.toLowerCase().includes(q) ||
                r.user_id.toLowerCase().includes(q)
            );
        });
    }, [rows, filterTier, selectedCountry, searchQuery]);

    const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
    const safePage = Math.min(currentPage, totalPages);
    const pagedRows = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredRows.slice(start, start + PAGE_SIZE);
    }, [filteredRows, safePage]);

    useEffect(() => {
        setCurrentPage(1);
    }, [filterTier, selectedCountry, searchQuery]);

    const progressPct = useMemo(() => {
        if (scrape.status === 'done') return 100;
        if (scrape.total_groups > 0) {
            return Math.min(99, Math.max(8, Math.round((scrape.groups_done / scrape.total_groups) * 100)));
        }
        return step === 'scraping' ? 10 : 0;
    }, [scrape, step]);

    const hasActiveSession = step !== 'phone' || rows.length > 0;

    return (
        <AuthenticatedLayout
            header={
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.28em] text-lime-500">
                            V3RNET • TELEGRAM EXTRACTOR
                        </p>
                        <h1 className="text-2xl sm:text-3xl font-black italic uppercase tracking-tight text-neutral-900 dark:text-white">
                            {t('Scrape Nomor Telegram', 'Telegram Number Extractor')}
                        </h1>
                    </div>
                    {account?.phone && (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-lime-500/10 border border-lime-500/30 text-xs font-mono font-bold text-lime-500">
                            <CheckCircle2 size={14} />
                            <span>{account.phone}</span>
                            {account.username && account.username !== '-' && (
                                <span className="text-neutral-400">({account.username})</span>
                            )}
                        </div>
                    )}
                </div>
            }
        >
            <Head title="Telegram Extractor" />

            <div className="space-y-5">
                {/* TOP CARD: INPUT NOMOR / OTP / 2FA + LOADING REALTIME + TOMBOL SELESAI & DOWNLOAD */}
                <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 shadow-sm space-y-4">
                    {step === 'phone' && (
                        <form onSubmit={handleSendCode} className="space-y-3">
                            <label className="block text-[11px] font-black uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                                {t('Masukkan Nomor HP Telegram', 'Enter Telegram Phone Number')}
                            </label>
                            <div className="flex flex-col sm:flex-row gap-2.5">
                                <div className="relative flex-1">
                                    <Phone size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-lime-500" />
                                    <input
                                        type="text"
                                        value={phone}
                                        onChange={(e) => setPhone(e.target.value)}
                                        placeholder="+62812xxxxxxxx"
                                        disabled={submitting}
                                        className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-sm font-bold text-neutral-900 dark:text-white focus:outline-none focus:border-lime-500"
                                    />
                                </div>
                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all disabled:opacity-60"
                                >
                                    {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                                    {t('Kirim Kode OTP', 'Send OTP Code')}
                                </button>
                            </div>
                        </form>
                    )}

                    {(step === 'otp' || step === 'password') && (
                        <form onSubmit={handleVerify} className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-black uppercase tracking-widest text-lime-500">
                                    {step === 'password'
                                        ? t('Masukkan Password 2FA Telegram', 'Enter Telegram 2FA Password')
                                        : t(`Masukkan Kode OTP (${phone})`, `Enter OTP Code (${phone})`)}
                                </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {step === 'otp' && (
                                    <div className="relative">
                                        <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-lime-500" />
                                        <input
                                            type="text"
                                            value={otpCode}
                                            onChange={(e) => setOtpCode(e.target.value)}
                                            placeholder={t('Kode OTP (contoh: 12345)', 'OTP Code (e.g. 12345)')}
                                            disabled={submitting}
                                            autoFocus
                                            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-sm font-bold text-neutral-900 dark:text-white focus:outline-none focus:border-lime-500"
                                        />
                                    </div>
                                )}
                                <div className={`relative ${step === 'password' ? 'sm:col-span-2' : ''}`}>
                                    <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-amber-400" />
                                    <input
                                        type="password"
                                        value={password2FA}
                                        onChange={(e) => setPassword2FA(e.target.value)}
                                        placeholder={
                                            step === 'password'
                                                ? t('Password 2FA (wajib)', '2FA Password (required)')
                                                : t('Password 2FA (opsional jika ada)', '2FA Password (optional)')
                                        }
                                        disabled={submitting}
                                        autoFocus={step === 'password'}
                                        className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 font-mono text-sm font-bold text-neutral-900 dark:text-white focus:outline-none focus:border-lime-500"
                                    />
                                </div>
                            </div>
                            <button
                                type="submit"
                                disabled={submitting}
                                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all disabled:opacity-60"
                            >
                                {submitting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                                {t('Verifikasi & Mulai Scrape', 'Verify & Start Scrape')}
                            </button>
                        </form>
                    )}

                    {/* Real-time Scraping Progress */}
                    {step === 'scraping' && (
                        <div className="p-3.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    {scrape.status === 'running' ? (
                                        <Loader2 size={16} className="text-lime-500 animate-spin flex-shrink-0" />
                                    ) : scrape.status === 'done' ? (
                                        <CheckCircle2 size={16} className="text-emerald-400 flex-shrink-0" />
                                    ) : (
                                        <AlertTriangle size={16} className="text-red-400 flex-shrink-0" />
                                    )}
                                    <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                                        {scrape.phase || t('Memproses...', 'Processing...')}
                                    </span>
                                </div>
                                <span className="text-[11px] font-mono font-black text-lime-500">
                                    {scrape.total_groups > 0
                                        ? `${scrape.groups_done}/${scrape.total_groups} ${t('Grup', 'Groups')} (${progressPct}%)`
                                        : `${progressPct}%`}
                                </span>
                            </div>

                            <div className="w-full h-2 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                <div
                                    className={`h-full transition-all duration-300 ${
                                        scrape.status === 'done'
                                            ? 'bg-emerald-500'
                                            : scrape.status === 'error'
                                            ? 'bg-red-500'
                                            : 'bg-lime-500'
                                    }`}
                                    style={{ width: `${progressPct}%` }}
                                />
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                                <span className="text-neutral-500 dark:text-neutral-400">
                                    {t('Total Nomor:', 'Total Numbers:')}{' '}
                                    <strong className="text-neutral-900 dark:text-white">{rows.length}</strong>
                                </span>
                                <span className="inline-flex items-center gap-1 text-amber-400 font-bold">
                                    <Crown size={12} />
                                    Premium: {scrape.premium_count}
                                </span>
                                <span className="text-cyan-400 font-bold">
                                    {t('Biasa:', 'Regular:')} {scrape.regular_count}
                                </span>
                            </div>

                            {scrape.error && (
                                <p className="text-xs font-bold text-red-400">{scrape.error}</p>
                            )}
                        </div>
                    )}

                    {statusNotice && (
                        <div className="px-3.5 py-2 rounded-lg bg-lime-500/10 border border-lime-500/30 text-xs font-bold text-lime-500">
                            {statusNotice}
                        </div>
                    )}
                    {errorMsg && (
                        <div className="px-3.5 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-400">
                            {errorMsg}
                        </div>
                    )}

                    {/* Action Buttons below input: Download & Selesai */}
                    {hasActiveSession && (
                        <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2.5">
                            <button
                                type="button"
                                onClick={handleDownload}
                                disabled={rows.length === 0 || downloading}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-900 dark:text-white text-xs font-black uppercase tracking-wider transition-all disabled:opacity-50"
                            >
                                {downloading ? (
                                    <Loader2 size={14} className="text-lime-500 animate-spin" />
                                ) : (
                                    <Download size={14} className="text-lime-500" />
                                )}
                                {downloading
                                    ? `${t('Mengunduh...', 'Downloading...')} ${downloadBytes > 0 ? `(${formatDownloadSize(downloadBytes)})` : ''}`
                                    : `${t('Download TXT', 'Download TXT')} (${rows.length})`}
                            </button>

                            <button
                                type="button"
                                onClick={() => setFinishModalOpen(true)}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-400 text-xs font-black uppercase tracking-wider transition-all"
                            >
                                <Power size={14} />
                                {t('Selesai', 'Finish')}
                            </button>
                        </div>
                    )}
                </div>

                {/* COUNTRY FILTER MENU (Bendera + Nama Negara seperti Prefix Tracker — Klik untuk Filter) */}
                {scrapedCountries.length > 0 && (
                    <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                            <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400">
                                {t(
                                    `Menu Negara Hasil Scrape (${scrapedCountries.length} Negara — Klik untuk Filter)`,
                                    `Scraped Countries Menu (${scrapedCountries.length} Countries — Click to Filter)`
                                )}
                            </span>
                            <div className="flex items-center gap-2">
                                {selectedCountry !== 'ALL' && (
                                    <button
                                        type="button"
                                        onClick={() => setSelectedCountry('ALL')}
                                        className="text-[10px] font-black uppercase text-lime-500 hover:underline"
                                    >
                                        {t('Reset Negara', 'Clear Country')} (+{selectedCountry})
                                    </button>
                                )}
                                {scrapedCountries.length > 8 && (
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
                                                        `Semua Negara (${scrapedCountries.length})`,
                                                        `All Countries (${scrapedCountries.length})`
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
                            {visibleCountries.map((cc) => {
                                const active = selectedCountry === cc.code;
                                return (
                                    <button
                                        key={cc.code}
                                        type="button"
                                        onClick={() => setSelectedCountry(active ? 'ALL' : cc.code)}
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
                                                <span className="text-xs font-black truncate">{cc.country}</span>
                                            </div>
                                            <span className="text-[10px] font-mono font-black text-lime-500">
                                                {cc.percent}%
                                            </span>
                                        </div>
                                        <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-neutral-400">
                                            <span className="font-mono">+{cc.code}</span>
                                            <span className="font-mono text-emerald-400">
                                                {cc.count.toLocaleString()}{' '}
                                                {cc.premiumCount > 0 ? `(${cc.premiumCount} prem)` : ''}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* BOTTOM CARD: LIVE SCRAPED NUMBERS TABLE */}
                <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden shadow-sm">
                    <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setFilterTier('ALL')}
                                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                    filterTier === 'ALL'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-300'
                                }`}
                            >
                                {t('Semua', 'All')} ({rows.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setFilterTier('PREMIUM')}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                    filterTier === 'PREMIUM'
                                        ? 'bg-amber-400 text-neutral-950'
                                        : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                                }`}
                            >
                                <Crown size={11} />
                                Premium ({rows.filter((r) => r.is_premium).length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setFilterTier('REGULAR')}
                                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                    filterTier === 'REGULAR'
                                        ? 'bg-cyan-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-300'
                                }`}
                            >
                                {t('Biasa', 'Regular')} ({rows.filter((r) => !r.is_premium).length})
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <div className="relative flex-1 sm:w-56">
                                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder={t('Cari nomor / @username / ID...', 'Search phone / @username / ID...')}
                                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-lime-500"
                                />
                            </div>
                            {filteredRows.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() =>
                                        handleCopy(filteredRows.map((r) => r.phone).join('\n'), 'copy-all-phones')
                                    }
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-lime-500/15 hover:bg-lime-500/25 border border-lime-500/30 text-lime-500 text-[10px] font-black uppercase tracking-wider transition-all"
                                >
                                    {copiedKey === 'copy-all-phones' ? <Check size={12} /> : <Copy size={12} />}
                                    {t('Salin Semua Nomor', 'Copy All Numbers')}
                                </button>
                            )}
                        </div>
                    </div>

                    {filteredRows.length > 0 ? (
                        <>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/60 text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                        <th className="py-2.5 px-3 sm:px-4 w-12">No.</th>
                                        <th className="py-2.5 px-3 sm:px-4">{t('Nomor HP', 'Phone Number')}</th>
                                        <th className="py-2.5 px-3 sm:px-4">Username</th>
                                        <th className="py-2.5 px-3 sm:px-4">ID • Status</th>
                                        <th className="py-2.5 px-3 sm:px-4">{t('Last Seen', 'Last Seen')}</th>
                                        <th className="py-2.5 px-3 sm:px-4 text-right">{t('Salin', 'Copy')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-xs">
                                    {pagedRows.map((row) => (
                                        <tr
                                            key={`${row.user_id}-${row.no}`}
                                            className={
                                                row.is_premium
                                                    ? 'bg-gradient-to-r from-amber-500/[0.12] via-yellow-500/[0.06] to-transparent border-l-4 border-l-amber-400 hover:from-amber-500/[0.18] transition-colors'
                                                    : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors'
                                            }
                                        >
                                            <td className="py-2.5 px-3 sm:px-4 font-mono font-bold text-neutral-500">
                                                {row.no}
                                            </td>
                                            <td className="py-2.5 px-3 sm:px-4 font-mono font-black">
                                                <span
                                                    className={
                                                        row.is_premium
                                                            ? 'text-amber-400'
                                                            : 'text-neutral-900 dark:text-white'
                                                    }
                                                >
                                                    {row.phone}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 sm:px-4 font-mono">
                                                <span
                                                    className={
                                                        row.username !== '-'
                                                            ? 'text-cyan-400 font-bold'
                                                            : 'text-neutral-500'
                                                    }
                                                >
                                                    {row.username}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 sm:px-4">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                                                        {row.user_id}
                                                    </span>
                                                    {row.is_premium ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 text-neutral-950 text-[9px] font-black uppercase tracking-wider shadow-sm shadow-amber-500/30">
                                                            <Crown size={10} />
                                                            PREMIUM
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 text-[9px] font-black uppercase tracking-wider">
                                                            <UserIcon size={10} />
                                                            {t('BIASA', 'REGULAR')}
                                                        </span>
                                                    )}
                                                </div>
                                                {row.name && row.name !== '-' && (
                                                    <div className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate max-w-[180px] mt-0.5">
                                                        {row.name}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3 sm:px-4 whitespace-nowrap">
                                                <span
                                                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                                                        row.last_seen === 'Online'
                                                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                                            : row.last_seen === 'Long time ago'
                                                            ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                                                            : row.last_seen === 'Recently'
                                                            ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                            : 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                    }`}
                                                >
                                                    {row.last_seen || 'Long time ago'}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 sm:px-4 text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(row.phone, `row-${row.no}`)}
                                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-black uppercase transition-all ${
                                                        copiedKey === `row-${row.no}`
                                                            ? 'bg-lime-500 text-neutral-950'
                                                            : row.is_premium
                                                            ? 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30'
                                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                                    }`}
                                                >
                                                    {copiedKey === `row-${row.no}` ? (
                                                        <>
                                                            <Check size={11} />
                                                            {t('Disalin', 'Copied')}
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Copy size={11} />
                                                            {t('Salin', 'Copy')}
                                                        </>
                                                    )}
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {totalPages > 1 && (
                            <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs">
                                <span className="font-mono text-neutral-500">
                                    {t('Halaman', 'Page')} {safePage} / {totalPages} ({filteredRows.length} {t('baris', 'rows')})
                                </span>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        disabled={safePage <= 1}
                                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                        className="px-3 py-1 rounded bg-neutral-100 dark:bg-neutral-800 font-bold disabled:opacity-40"
                                    >
                                        {t('Sebelumnya', 'Prev')}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={safePage >= totalPages}
                                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                        className="px-3 py-1 rounded bg-neutral-100 dark:bg-neutral-800 font-bold disabled:opacity-40"
                                    >
                                        {t('Berikutnya', 'Next')}
                                    </button>
                                </div>
                            </div>
                        )}
                        </>
                    ) : (
                        <div className="py-12 px-4 text-center space-y-2">
                            <p className="text-xs font-bold text-neutral-500 dark:text-neutral-400">
                                {step === 'scraping' && scrape.status === 'running'
                                    ? t('Sedang memindai kontak & grup Telegram secara realtime...', 'Scanning Telegram contacts & groups in real time...')
                                    : t('Belum ada nomor yang di-scrape. Masukkan nomor HP Telegram di atas untuk memulai.', 'No scraped numbers yet. Enter your Telegram phone number above to begin.')}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            {/* CONFIRMATION MODAL FOR "SELESAI" */}
            {finishModalOpen && (
                <div
                    className="fixed inset-0 z-[990] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
                    onClick={() => !finishing && setFinishModalOpen(false)}
                >
                    <div
                        className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-5 shadow-2xl space-y-4"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 flex-shrink-0">
                                <AlertTriangle size={20} />
                            </div>
                            <div className="space-y-1">
                                <h3 className="text-sm font-black uppercase tracking-wider text-neutral-900 dark:text-white">
                                    {t('Konfirmasi Selesai Sesi', 'Finish Session Confirmation')}
                                </h3>
                                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                                    {t(
                                        'Apakah Anda ingin selesai? Sesi Telegram akan dihapus dan seluruh data hasil scrape akan dihapus permanen. Silakan download file terlebih dahulu sebelum mengakhiri.',
                                        'Are you sure you want to finish? The Telegram session and all scraped data will be permanently deleted. Please download the file first.'
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2 pt-2">
                            <button
                                type="button"
                                onClick={handleDownload}
                                disabled={rows.length === 0}
                                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all disabled:opacity-50"
                            >
                                <Download size={14} />
                                {t('Download Dulu', 'Download First')}
                            </button>
                            <button
                                type="button"
                                onClick={handleFinishSession}
                                disabled={finishing}
                                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-500 hover:bg-red-400 text-white text-xs font-black uppercase tracking-wider transition-all disabled:opacity-60"
                            >
                                {finishing ? <Loader2 size={14} className="animate-spin" /> : <Power size={14} />}
                                {t('Ya, Hapus Sesi & Data', 'Yes, Delete Session')}
                            </button>
                        </div>

                        <button
                            type="button"
                            onClick={() => setFinishModalOpen(false)}
                            disabled={finishing}
                            className="w-full py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-xs font-bold uppercase tracking-wider hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
                        >
                            {t('Batal', 'Cancel')}
                        </button>
                    </div>
                </div>
            )}
        </AuthenticatedLayout>
    );
}
