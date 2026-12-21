import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, usePage } from '@inertiajs/react';
import axios from 'axios';
import { useLang } from '@/lib/i18n';
import { DEFAULT_USER_TIMEZONE, TimezoneMeta, resolveTimezoneMeta } from '@/lib/timezone';
import { useRealtimeStream } from '@/lib/useRealtimeStream';
import {
    Activity,
    AlertTriangle,
    Ban,
    Bot,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Clock,
    Copy,
    Cpu,
    Eye,
    Globe,
    Laptop,
    Loader2,
    Network,
    RefreshCw,
    RotateCcw,
    Search,
    ShieldAlert,
    ShieldCheck,
    Smartphone,
    Terminal,
    Trash2,
    Users,
    Wifi,
    X,
} from 'lucide-react';

interface DevicePreview {
    id: number;
    ip_address: string;
    forwarded_chain: string | null;
    country_code: string | null;
    client_kind: string;
    client_label: string;
    device_type: string;
    os_name: string | null;
    browser_name: string | null;
    device_model: string | null;
    is_automated: boolean;
    is_proxy_forwarded: boolean;
    session_id_hash: string | null;
    last_route: string | null;
    last_method?: string | null;
    total_hits: number;
    api_hits: number;
    is_online_15m: boolean;
    first_seen_local: string;
    last_seen_local: string;
    user_agent: string | null;
    header_signals: Record<string, string>;
}

interface MonitoredUserSummary {
    id: number;
    name: string;
    username: string;
    email: string;
    avatar_url: string | null;
    role: string;
    is_admin: boolean;
    is_banned: boolean;
    ban_reason: string | null;
    banned_at_ts?: number;
    banned_at_local?: string | null;
    is_whitelisted?: boolean;
    whitelist_note?: string | null;
    whitelisted_at_local?: string | null;
    is_online_15m: boolean;
    risk_level: 'critical' | 'warning' | 'normal';
    risk_score: number;
    risk_reasons: string[];
    verdict_code?: 'web_clone' | 'bot_forwarder' | 'confirmed_share' | 'personal_2_device' | 'normal' | string;
    verdict_label?: string;
    clone_hits?: number;
    active_ips_15m: number;
    unique_ips_24h: number;
    unique_ips_total: number;
    unique_devices_24h: number;
    unique_devices_total: number;
    distinct_os_count: number;
    countries: string[];
    automated_hits: number;
    total_hits: number;
    api_hits: number;
    last_seen_ts: number;
    last_seen_local: string;
    devices: DevicePreview[];
}

interface AccessLogEntry {
    id: number;
    user_id: number;
    user_name: string;
    user_username: string;
    user_role: string;
    event_type: string;
    severity: 'critical' | 'warning' | 'info' | string;
    ip_address: string;
    forwarded_chain: string | null;
    country_code: string | null;
    client_kind: string;
    client_label: string;
    device_type: string;
    method: string;
    path: string;
    route_name: string | null;
    session_id_hash: string | null;
    summary: string;
    user_agent: string | null;
    meta: Record<string, unknown>;
    time_local: string;
}

interface MonitoringSnapshot {
    ok: boolean;
    tz_meta?: TimezoneMeta;
    now_local: string;
    summary: {
        monitored_users: number;
        online_15m_users: number;
        sharing_suspects: number;
        automated_script_users: number;
        clone_web_users?: number;
        critical_events_24h: number;
        whitelisted_users?: number;
        banned_users?: number;
    };
    users: MonitoredUserSummary[];
    whitelisted_users?: MonitoredUserSummary[];
    banned_users?: MonitoredUserSummary[];
    logs: AccessLogEntry[];
}

interface UserForensicDetail {
    ok: boolean;
    tz_meta?: TimezoneMeta;
    user: {
        id: number;
        name: string;
        username: string;
        email: string;
        role: string;
        is_admin: boolean;
        is_banned: boolean;
        ban_reason: string | null;
        is_whitelisted?: boolean;
        whitelist_note?: string | null;
    };
    devices: DevicePreview[];
    logs: AccessLogEntry[];
}

type UserFilterTab = 'ALL' | 'CRITICAL' | 'SHARING' | 'AUTOMATED' | 'CLONE' | 'ONLINE';
type LogCategoryTab = 'all' | 'critical' | 'automated' | 'clone' | 'sharing';

function clientBadgeMeta(kind: string, deviceType: string): { tag: string; colorClass: string } {
    switch (kind) {
        case 'web_clone':
            return {
                tag: 'CLONE WEB',
                colorClass: 'bg-fuchsia-500/20 text-fuchsia-400 border-fuchsia-500/45',
            };
        case 'python':
            return {
                tag: 'PYTHON',
                colorClass: 'bg-red-500/15 text-red-400 border-red-500/40',
            };
        case 'nodejs':
            return {
                tag: 'NODE.JS',
                colorClass: 'bg-orange-500/15 text-orange-400 border-orange-500/40',
            };
        case 'cookie_forwarder':
            return {
                tag: 'FORWARDER',
                colorClass: 'bg-rose-500/20 text-rose-400 border-rose-500/40',
            };
        case 'curl_cli':
            return {
                tag: 'CURL / CLI',
                colorClass: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
            };
        case 'go_http':
        case 'api_tool':
        case 'headless_bot':
            return {
                tag: 'BOT / API',
                colorClass: 'bg-purple-500/15 text-purple-400 border-purple-500/40',
            };
        case 'in_app':
            return {
                tag: 'IN-APP',
                colorClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
            };
        default:
            return deviceType === 'mobile' || deviceType === 'tablet'
                ? {
                      tag: 'HP / MOBILE',
                      colorClass: 'bg-cyan-500/12 text-cyan-500 dark:text-cyan-400 border-cyan-500/30',
                  }
                : {
                      tag: 'PC / DESKTOP',
                      colorClass: 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700',
                  };
    }
}

function ClientIcon({ kind, deviceType, size = 14 }: { kind: string; deviceType: string; size?: number }) {
    if (kind === 'web_clone') {
        return <Globe size={size} className="text-fuchsia-400 flex-shrink-0" />;
    }
    if (kind === 'python' || kind === 'nodejs' || kind === 'curl_cli') {
        return <Terminal size={size} className="text-red-400 flex-shrink-0" />;
    }
    if (kind === 'cookie_forwarder' || kind === 'go_http' || kind === 'api_tool' || kind === 'headless_bot') {
        return <Bot size={size} className="text-rose-400 flex-shrink-0" />;
    }
    if (deviceType === 'mobile' || deviceType === 'tablet') {
        return <Smartphone size={size} className="text-cyan-400 flex-shrink-0" />;
    }
    return <Laptop size={size} className="text-lime-500 flex-shrink-0" />;
}

function eventTypeBadge(eventType: string, t: (id: string, en: string) => string): { label: string; cls: string } {
    switch (eventType) {
        case 'web_clone_detected':
            return {
                label: t('CLONE WEB / MIRROR', 'WEB CLONE / MIRROR'),
                cls: 'bg-fuchsia-600 text-white',
            };
        case 'header_spoofing':
            return {
                label: t('SPOOF IP / PROXY', 'IP / PROXY SPOOF'),
                cls: 'bg-pink-600 text-white',
            };
        case 'bot_velocity':
            return {
                label: t('BOT GACHA BURST', 'BOT GACHA BURST'),
                cls: 'bg-red-600 text-white',
            };
        case 'script_detected':
            return {
                label: t('SCRIPT / BOT', 'SCRIPT / BOT'),
                cls: 'bg-red-500 text-white',
            };
        case 'forwarder_detected':
            return {
                label: t('FORWARDER', 'FORWARDER'),
                cls: 'bg-rose-600 text-white',
            };
        case 'cloned_cookie_sharing':
            return {
                label: t('CLONED COOKIE', 'CLONED COOKIE'),
                cls: 'bg-purple-600 text-white',
            };
        case 'concurrent_sharing':
            return {
                label: t('LIVE SHARE AKUN', 'LIVE ACCOUNT SHARE'),
                cls: 'bg-orange-500 text-neutral-950',
            };
        case 'new_device':
            return {
                label: t('PERANGKAT BARU', 'NEW DEVICE'),
                cls: 'bg-amber-500/20 text-amber-500 border border-amber-500/40',
            };
        case 'ip_change':
            return {
                label: t('GANTI IP', 'IP CHANGE'),
                cls: 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40',
            };
        default:
            return {
                label: eventType.toUpperCase(),
                cls: 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300',
            };
    }
}

export default function AdminMonitoringPage() {
    const pageProps = usePage().props as unknown as {
        initialMonitoring: MonitoringSnapshot;
        auth?: { user?: { timezone?: string } };
    };
    const { t } = useLang();

    const [data, setData] = useState<MonitoringSnapshot>(pageProps.initialMonitoring);
    const [activeView, setActiveView] = useState<'users' | 'logs' | 'whitelist' | 'banned'>('users');
    const [userFilter, setUserFilter] = useState<UserFilterTab>('ALL');
    const [userSearch, setUserSearch] = useState<string>('');
    const [whitelistSearch, setWhitelistSearch] = useState<string>('');
    const [bannedSearch, setBannedSearch] = useState<string>('');
    const [quickAddUserId, setQuickAddUserId] = useState<string>('');
    const [quickAddNote, setQuickAddNote] = useState<string>('');
    const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
    const [editingNoteVal, setEditingNoteVal] = useState<string>('');
    const [logCategory, setLogCategory] = useState<LogCategoryTab>('all');
    const [logSearch, setLogSearch] = useState<string>('');
    const [expandedLogIds, setExpandedLogIds] = useState<Record<number, boolean>>({});

    const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
    const [refreshing, setRefreshing] = useState<boolean>(false);
    const [copiedKey, setCopiedKey] = useState<string>('');

    // User Forensic Drilldown Modal State
    const [detailModalOpen, setDetailModalOpen] = useState<boolean>(false);
    const [detailLoading, setDetailLoading] = useState<boolean>(false);
    const [userDetail, setUserDetail] = useState<UserForensicDetail | null>(null);
    const [expandedDeviceIds, setExpandedDeviceIds] = useState<Record<number, boolean>>({});
    const [actionBusyId, setActionBusyId] = useState<number | null>(null);

    const inFlightRef = useRef<boolean>(false);
    const logCatRef = useRef<LogCategoryTab>(logCategory);
    logCatRef.current = logCategory;

    const tzMeta = useMemo(
        () => resolveTimezoneMeta(pageProps.auth?.user?.timezone || DEFAULT_USER_TIMEZONE, data?.tz_meta),
        [pageProps.auth?.user?.timezone, data?.tz_meta]
    );

    const handleCopy = (val: string, key: string) => {
        if (!val) return;
        navigator.clipboard?.writeText(val);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1500);
    };

    const fetchSnapshot = async (catOverride?: LogCategoryTab, manual = false) => {
        if (inFlightRef.current && !manual) return;
        inFlightRef.current = true;
        if (manual) setRefreshing(true);

        try {
            const resp = await axios.get<MonitoringSnapshot>(route('v3rnet.api.admin.monitoring'), {
                params: { category: catOverride ?? logCatRef.current },
                timeout: 12000,
            });
            if (resp.data && Array.isArray(resp.data.users)) {
                setData(resp.data);
            }
        } catch {
            // Preserve existing snapshot on transient error
        } finally {
            inFlightRef.current = false;
            if (manual) setRefreshing(false);
        }
    };

    const realtime = useRealtimeStream<MonitoringSnapshot>({
        channel: 'monitoring',
        enabled: autoRefresh,
        params: {
            tz: tzMeta.tz,
            category: logCategory,
        },
        onMessage: (snap) => {
            if (snap && Array.isArray(snap.users)) {
                setData(snap);
            }
        },
    });

    // Zero-polling when realtime.js SSE stream is connected; fallback polling ONLY if stream is offline
    useEffect(() => {
        if (!autoRefresh || realtime.status !== 'fallback') return;
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchSnapshot();
            }
        }, 8000);
        return () => window.clearInterval(timer);
    }, [autoRefresh, realtime.status]);

    const openUserDetail = async (userId: number) => {
        setDetailModalOpen(true);
        setDetailLoading(true);
        setExpandedDeviceIds({});
        try {
            const resp = await axios.get<UserForensicDetail>(route('v3rnet.api.admin.monitoring.user', userId), {
                timeout: 12000,
            });
            if (resp.data?.ok) {
                setUserDetail(resp.data);
            }
        } finally {
            setDetailLoading(false);
        }
    };

    const handleResetUserLogs = async (userId: number, userName: string) => {
        if (
            !confirm(
                t(
                    `Reset semua riwayat perangkat & log akses untuk ${userName}?`,
                    `Reset all device history & access logs for ${userName}?`
                )
            )
        ) {
            return;
        }
        setActionBusyId(userId);
        try {
            await axios.delete(route('v3rnet.api.admin.monitoring.reset', userId));
            await fetchSnapshot(undefined, true);
            if (userDetail?.user?.id === userId) {
                await openUserDetail(userId);
            }
        } finally {
            setActionBusyId(null);
        }
    };

    const handleToggleBanUser = async (u: { id: number; name: string; is_banned: boolean; is_admin: boolean }) => {
        if (u.is_admin) return;
        const msg = u.is_banned
            ? t(`Buka ban untuk akun ${u.name}?`, `Unban ${u.name}?`)
            : t(
                  `Ban akun ${u.name} karena indikasi berbagi akun / forwarder?`,
                  `Ban ${u.name} for account sharing / forwarder activity?`
              );
        if (!confirm(msg)) return;

        setActionBusyId(u.id);
        try {
            const resp = await axios.post(route('v3rnet.api.admin.monitoring.toggle-ban', u.id), {
                reason: 'Terdeteksi berbagi akses akun / penggunaan forwarder atau script otomatis.',
            });
            if (resp.data?.ok) {
                await fetchSnapshot(undefined, true);
                if (userDetail?.user?.id === u.id) {
                    setUserDetail((prev) =>
                        prev
                            ? {
                                  ...prev,
                                  user: {
                                      ...prev.user,
                                      is_banned: Boolean(resp.data.is_banned),
                                      ban_reason: resp.data.ban_reason || null,
                                  },
                              }
                            : null
                    );
                }
            }
        } finally {
            setActionBusyId(null);
        }
    };

    const handleToggleWhitelistUser = async (
        target: { id: number; name: string; is_whitelisted?: boolean; is_admin?: boolean },
        explicitState?: boolean,
        customNote?: string
    ) => {
        const nextState = explicitState !== undefined ? explicitState : !Boolean(target.is_whitelisted);
        const noteToSend =
            customNote !== undefined
                ? customNote
                : nextState
                ? target.is_admin
                    ? 'Admin Utama'
                    : 'Diizinkan Multi-Device Pribadi (PC + HP)'
                : '';

        setActionBusyId(target.id);
        try {
            const resp = await axios.post(route('v3rnet.api.admin.monitoring.toggle-whitelist', target.id), {
                whitelisted: nextState,
                note: noteToSend,
            });
            if (resp.data?.ok) {
                await fetchSnapshot(undefined, true);
                if (userDetail?.user?.id === target.id) {
                    setUserDetail((prev) =>
                        prev
                            ? {
                                  ...prev,
                                  user: {
                                      ...prev.user,
                                      is_whitelisted: Boolean(resp.data.is_whitelisted),
                                      whitelist_note: resp.data.whitelist_note || null,
                                  },
                              }
                            : null
                    );
                }
            }
        } finally {
            setActionBusyId(null);
        }
    };

    const whitelistedList = useMemo(() => data?.whitelisted_users || [], [data?.whitelisted_users]);
    const bannedList = useMemo(() => data?.banned_users || [], [data?.banned_users]);

    const filteredWhitelistedUsers = useMemo(() => {
        const q = whitelistSearch.trim().toLowerCase();
        if (!q) return whitelistedList;
        return whitelistedList.filter((u) => {
            const devText = u.devices
                .map((d) => `${d.ip_address} ${d.client_label} ${d.os_name || ''}`)
                .join(' ')
                .toLowerCase();
            return (
                u.name.toLowerCase().includes(q) ||
                u.username.toLowerCase().includes(q) ||
                u.email.toLowerCase().includes(q) ||
                (u.whitelist_note || '').toLowerCase().includes(q) ||
                devText.includes(q)
            );
        });
    }, [whitelistedList, whitelistSearch]);

    const filteredBannedUsers = useMemo(() => {
        const q = bannedSearch.trim().toLowerCase();
        if (!q) return bannedList;
        return bannedList.filter((u) => {
            const devText = u.devices
                .map((d) => `${d.ip_address} ${d.client_label} ${d.client_kind} ${d.os_name || ''}`)
                .join(' ')
                .toLowerCase();
            return (
                u.name.toLowerCase().includes(q) ||
                u.username.toLowerCase().includes(q) ||
                u.email.toLowerCase().includes(q) ||
                (u.ban_reason || '').toLowerCase().includes(q) ||
                u.risk_reasons.join(' ').toLowerCase().includes(q) ||
                devText.includes(q)
            );
        });
    }, [bannedList, bannedSearch]);

    const filteredUsers = useMemo(() => {
        const q = userSearch.trim().toLowerCase();
        return (data?.users || []).filter((u) => {
            if (userFilter === 'CRITICAL' && u.risk_level !== 'critical') return false;
            if (
                userFilter === 'SHARING' &&
                u.active_ips_15m < 2 &&
                u.distinct_os_count < 2 &&
                !u.risk_reasons.some((r) => r.toLowerCase().includes('bersamaan') || r.toLowerCase().includes('cookie') || r.toLowerCase().includes('perangkat'))
            ) {
                return false;
            }
            if (userFilter === 'AUTOMATED' && u.automated_hits <= 0 && u.verdict_code !== 'bot_forwarder') return false;
            if (userFilter === 'CLONE' && (u.clone_hits || 0) <= 0 && u.verdict_code !== 'web_clone') return false;
            if (userFilter === 'ONLINE' && !u.is_online_15m) return false;

            if (!q) return true;

            const deviceHaystack = u.devices
                .map((d) => `${d.ip_address} ${d.client_label} ${d.client_kind} ${d.os_name || ''} ${d.forwarded_chain || ''}`)
                .join(' ')
                .toLowerCase();

            return (
                u.name.toLowerCase().includes(q) ||
                u.username.toLowerCase().includes(q) ||
                u.email.toLowerCase().includes(q) ||
                deviceHaystack.includes(q) ||
                u.risk_reasons.join(' ').toLowerCase().includes(q)
            );
        });
    }, [data?.users, userFilter, userSearch]);

    const filteredLogs = useMemo(() => {
        const q = logSearch.trim().toLowerCase();
        return (data?.logs || []).filter((lg) => {
            if (!q) return true;
            return (
                lg.user_name.toLowerCase().includes(q) ||
                lg.user_username.toLowerCase().includes(q) ||
                lg.ip_address.toLowerCase().includes(q) ||
                lg.client_label.toLowerCase().includes(q) ||
                lg.client_kind.toLowerCase().includes(q) ||
                lg.summary.toLowerCase().includes(q) ||
                lg.path.toLowerCase().includes(q) ||
                (lg.user_agent || '').toLowerCase().includes(q)
            );
        });
    }, [data?.logs, logSearch]);

    return (
        <div className="max-w-7xl mx-auto space-y-4 sm:space-y-5 pb-20">
            <Head title={t('Monitoring Akses & Keamanan Akun', 'Account Access & Security Monitor')} />

            {/* Top Hero Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-5">
                <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-500/15 border border-red-500/30 text-red-500 dark:text-red-400 text-[10px] font-black uppercase tracking-widest">
                            <ShieldAlert size={12} />
                            {t('RADAR ANTI-SHARE & DETEKSI BOT / FORWARDER', 'ANTI-SHARING & BOT / FORWARDER RADAR')}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-[10px] font-mono font-bold text-neutral-600 dark:text-neutral-300">
                            <Clock size={11} className="text-lime-500" />
                            {tzMeta.abbr} {data?.now_local || '--:--:--'}
                        </span>
                    </div>
                    <h1 className="text-xl sm:text-2xl font-black tracking-tight text-neutral-900 dark:text-white uppercase italic">
                        MONITORING <span className="text-lime-500">AKSES AKUN</span>
                    </h1>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">
                        {t(
                            'Mendeteksi otomatis akun yang dipakai bersama (multi-IP / multi-HP & PC), cloned session cookie, script Python, Node.js, cURL, maupun HTTP forwarder.',
                            'Automatically detects shared accounts (concurrent IPs / multi-device), cloned session cookies, Python scripts, Node.js, cURL, and HTTP forwarders.'
                        )}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => setAutoRefresh((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-black uppercase tracking-wider border transition-all ${
                            autoRefresh
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500 dark:text-emerald-400'
                                : 'bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-500'
                        }`}
                    >
                        <Wifi size={13} className={autoRefresh ? 'animate-pulse' : ''} />
                        {!autoRefresh
                            ? 'Paused'
                            : realtime.isLive
                            ? t('Realtime Node', 'Realtime Node')
                            : 'Fallback'}
                    </button>

                    <button
                        type="button"
                        disabled={refreshing}
                        onClick={() => fetchSnapshot(undefined, true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-colors disabled:opacity-50"
                    >
                        <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
                        {t('Refresh', 'Refresh')}
                    </button>
                </div>
            </div>

            {/* 4 Responsive KPI Cards (2x2 on Mobile, 4 cols on Desktop) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
                <button
                    type="button"
                    onClick={() => {
                        setActiveView('users');
                        setUserFilter(userFilter === 'ONLINE' ? 'ALL' : 'ONLINE');
                    }}
                    className={`text-left rounded-xl border p-3.5 transition-all ${
                        activeView === 'users' && userFilter === 'ONLINE'
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-emerald-500/40'
                    }`}
                >
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-500">
                        <span>{t('Online (<15m)', 'Online (<15m)')}</span>
                        <Activity size={14} />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-1.5">
                        <span className="text-2xl font-black font-mono text-neutral-900 dark:text-white">
                            {data?.summary?.online_15m_users ?? 0}
                        </span>
                        <span className="text-[11px] font-mono text-neutral-400">
                            / {data?.summary?.monitored_users ?? 0} {t('akun', 'users')}
                        </span>
                    </div>
                    <p className="mt-1 text-[10px] text-neutral-500 truncate">
                        {t('Ketuk untuk filter user aktif', 'Tap to filter online users')}
                    </p>
                </button>

                <button
                    type="button"
                    onClick={() => {
                        setActiveView('users');
                        setUserFilter(userFilter === 'SHARING' ? 'ALL' : 'SHARING');
                    }}
                    className={`text-left rounded-xl border p-3.5 transition-all ${
                        activeView === 'users' && userFilter === 'SHARING'
                            ? 'border-orange-500 bg-orange-500/10'
                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-orange-500/40'
                    }`}
                >
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-orange-500">
                        <span>{t('Indikasi Share Akun', 'Sharing Suspects')}</span>
                        <Users size={14} />
                    </div>
                    <div className="mt-1.5 text-2xl font-black font-mono text-neutral-900 dark:text-white">
                        {data?.summary?.sharing_suspects ?? 0}
                    </div>
                    <p className="mt-1 text-[10px] text-neutral-500 truncate">
                        {t('Multi-IP live / Multi-Perangkat', 'Concurrent IP / Multi-Device')}
                    </p>
                </button>

                <button
                    type="button"
                    onClick={() => {
                        setActiveView('users');
                        setUserFilter(userFilter === 'AUTOMATED' ? 'ALL' : 'AUTOMATED');
                    }}
                    className={`text-left rounded-xl border p-3.5 transition-all ${
                        activeView === 'users' && userFilter === 'AUTOMATED'
                            ? 'border-red-500 bg-red-500/10'
                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-red-500/40'
                    }`}
                >
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-red-500">
                        <span>{t('Python / Node / Fwd', 'Python / Node / Fwd')}</span>
                        <Bot size={14} />
                    </div>
                    <div className="mt-1.5 text-2xl font-black font-mono text-neutral-900 dark:text-white">
                        {data?.summary?.automated_script_users ?? 0}
                    </div>
                    <p className="mt-1 text-[10px] text-neutral-500 truncate">
                        {t('Terdeteksi script / forwarder', 'Script / cookie forwarder')}
                    </p>
                </button>

                <button
                    type="button"
                    onClick={() => {
                        setActiveView('logs');
                        setLogCategory('critical');
                        fetchSnapshot('critical', true);
                    }}
                    className={`text-left rounded-xl border p-3.5 transition-all ${
                        activeView === 'logs' && logCategory === 'critical'
                            ? 'border-rose-500 bg-rose-500/10'
                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-rose-500/40'
                    }`}
                >
                    <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-rose-500">
                        <span>{t('Alert Kritis (24j)', 'Critical Alerts (24h)')}</span>
                        <AlertTriangle size={14} />
                    </div>
                    <div className="mt-1.5 text-2xl font-black font-mono text-neutral-900 dark:text-white">
                        {data?.summary?.critical_events_24h ?? 0}
                    </div>
                    <p className="mt-1 text-[10px] text-neutral-500 truncate">
                        {t('Lihat log temuan kritis', 'Inspect critical forensic logs')}
                    </p>
                </button>
            </div>

            {/* Primary View Switcher Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto p-1 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
                    <button
                        type="button"
                        onClick={() => setActiveView('users')}
                        className={`flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                            activeView === 'users'
                                ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                : 'text-neutral-600 dark:text-neutral-300 hover:text-lime-500'
                        }`}
                    >
                        <Users size={14} />
                        <span className="truncate">{t('Per Akun', 'Per User Radar')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveView('logs')}
                        className={`flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                            activeView === 'logs'
                                ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                : 'text-neutral-600 dark:text-neutral-300 hover:text-lime-500'
                        }`}
                    >
                        <Network size={14} />
                        <span className="truncate">{t('Live Log', 'Live Access Logs')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveView('whitelist')}
                        className={`flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                            activeView === 'whitelist'
                                ? 'bg-lime-500 text-neutral-950 shadow-sm'
                                : 'text-neutral-600 dark:text-neutral-300 hover:text-lime-500'
                        }`}
                    >
                        <ShieldCheck size={14} />
                        <span className="truncate">
                            {t(
                                `Whitelist (${data?.summary?.whitelisted_users ?? whitelistedList.length})`,
                                `Whitelist (${data?.summary?.whitelisted_users ?? whitelistedList.length})`
                            )}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveView('banned')}
                        className={`flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-black uppercase tracking-wider transition-all ${
                            activeView === 'banned'
                                ? 'bg-red-600 text-white shadow-sm'
                                : 'text-neutral-600 dark:text-neutral-300 hover:text-red-500'
                        }`}
                    >
                        <Ban size={14} className={activeView === 'banned' ? 'text-white' : 'text-red-500'} />
                        <span className="truncate">
                            {t(
                                `Dibanned (${data?.summary?.banned_users ?? bannedList.length})`,
                                `Banned (${data?.summary?.banned_users ?? bannedList.length})`
                            )}
                        </span>
                    </button>
                </div>
            </div>

            {/* TAB 1: PER-USER ANTI-SHARING & DEVICE RADAR */}
            {activeView === 'users' && (
                <div className="space-y-3">
                    {/* Search & Filter Bar */}
                    <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-3">
                        <div className="relative">
                            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                type="text"
                                value={userSearch}
                                onChange={(e) => setUserSearch(e.target.value)}
                                placeholder={t(
                                    'Cari nama, @username, IP, tipe HP (iPhone/Android/Windows), Python, Node.js, Forwarder...',
                                    'Search name, @username, IP, device (iPhone/Android/Windows), Python, Node.js, Forwarder...'
                                )}
                                className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                            <button
                                type="button"
                                onClick={() => setUserFilter('ALL')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    userFilter === 'ALL'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                }`}
                            >
                                <span>{t('Semua Akun', 'All Accounts')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setUserFilter('CRITICAL')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    userFilter === 'CRITICAL'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                }`}
                            >
                                <ShieldAlert size={12} className={userFilter === 'CRITICAL' ? 'text-neutral-950' : 'text-red-500'} />
                                <span>{t('Kritis / Bot / Live Share', 'Critical / Bot / Live Share')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setUserFilter('SHARING')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    userFilter === 'SHARING'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                }`}
                            >
                                <Users size={12} className={userFilter === 'SHARING' ? 'text-neutral-950' : 'text-amber-500'} />
                                <span>{t('Multi-Device / Share', 'Multi-Device / Sharing')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setUserFilter('AUTOMATED')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    userFilter === 'AUTOMATED'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                }`}
                            >
                                <Bot size={12} className={userFilter === 'AUTOMATED' ? 'text-neutral-950' : 'text-rose-500'} />
                                <span>{t('Python / Node / Forwarder', 'Python / Node / Forwarder')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setUserFilter('CLONE')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    userFilter === 'CLONE'
                                        ? 'bg-fuchsia-500 text-white'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-fuchsia-400'
                                }`}
                            >
                                <Globe size={12} className={userFilter === 'CLONE' ? 'text-white' : 'text-fuchsia-400'} />
                                <span>
                                    {t(
                                        `Clone Web / Spoof (${data?.summary?.clone_web_users ?? 0})`,
                                        `Web Clone / Spoof (${data?.summary?.clone_web_users ?? 0})`
                                    )}
                                </span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setUserFilter('ONLINE')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    userFilter === 'ONLINE'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                }`}
                            >
                                <span className={`w-2 h-2 rounded-full ${userFilter === 'ONLINE' ? 'bg-neutral-950' : 'bg-emerald-400'}`} />
                                <span>{t('Sedang Online', 'Online Now')}</span>
                            </button>
                        </div>
                    </div>

                    {/* User Forensic Cards (Mobile-first responsive layout) */}
                    {filteredUsers.length === 0 ? (
                        <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 py-14 text-center text-xs font-bold text-neutral-500">
                            {t('Tidak ada akun yang cocok dengan filter ini.', 'No user accounts match this filter.')}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {filteredUsers.map((u) => {
                                const borderCls = u.is_banned
                                    ? 'border-red-500/60 bg-red-500/[0.03]'
                                    : u.risk_level === 'critical'
                                    ? 'border-red-500/70 bg-white dark:bg-neutral-900 shadow-sm shadow-red-500/10'
                                    : u.risk_level === 'warning'
                                    ? 'border-amber-500/50 bg-white dark:bg-neutral-900'
                                    : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900';

                                return (
                                    <div
                                        key={u.id}
                                        className={`rounded-xl border p-3.5 sm:p-4 space-y-3 transition-all ${borderCls}`}
                                    >
                                        {/* Top Row: User Identity + Risk Status + Actions */}
                                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                            <div className="flex items-start gap-3 min-w-0">
                                                <div className="relative flex-shrink-0">
                                                    <div className="w-11 h-11 rounded-xl bg-neutral-200 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 flex items-center justify-center font-black text-sm uppercase text-neutral-800 dark:text-white overflow-hidden">
                                                        {u.avatar_url ? (
                                                            <img
                                                                src={u.avatar_url}
                                                                alt={u.name}
                                                                className="w-full h-full object-cover"
                                                            />
                                                        ) : (
                                                            (u.name || 'U').slice(0, 2)
                                                        )}
                                                    </div>
                                                    {u.is_online_15m && (
                                                        <span
                                                            title="Online < 15m"
                                                            className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-white dark:border-neutral-900"
                                                        />
                                                    )}
                                                </div>

                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <h3 className="text-sm font-black text-neutral-900 dark:text-white truncate">
                                                            {u.name}
                                                        </h3>
                                                        {u.username && (
                                                            <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[10px] font-bold text-lime-600 dark:text-lime-400">
                                                                @{u.username}
                                                            </span>
                                                        )}
                                                        <span
                                                            className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                                                u.role === 'admin'
                                                                    ? 'bg-cyan-500/15 text-cyan-400'
                                                                    : u.role === 'vvip'
                                                                    ? 'bg-amber-500/15 text-amber-400'
                                                                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                                                            }`}
                                                        >
                                                            {u.role}
                                                        </span>
                                                        {u.is_banned && (
                                                            <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[9px] font-black uppercase">
                                                                BANNED
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-0.5">
                                                        <span className="truncate">{u.email}</span>
                                                        <span>•</span>
                                                        <span>
                                                            {t('Akses Terakhir:', 'Last Seen:')}{' '}
                                                            <strong className="text-neutral-700 dark:text-neutral-200">
                                                                {u.last_seen_local}
                                                            </strong>
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Risk Badge + Clear Verdict Pill + Action Buttons */}
                                            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
                                                {u.verdict_code && u.verdict_code !== 'normal' && (
                                                    <span
                                                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border ${
                                                            u.verdict_code === 'web_clone'
                                                                ? 'bg-fuchsia-500/20 border-fuchsia-500/50 text-fuchsia-400'
                                                                : u.verdict_code === 'bot_forwarder'
                                                                ? 'bg-rose-500/20 border-rose-500/50 text-rose-400'
                                                                : u.verdict_code === 'confirmed_share'
                                                                ? 'bg-orange-500/20 border-orange-500/50 text-orange-400'
                                                                : 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                                                        }`}
                                                    >
                                                        {u.verdict_label}
                                                    </span>
                                                )}
                                                {u.risk_level === 'critical' ? (
                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/15 border border-red-500/40 text-red-500 dark:text-red-400 text-[10px] font-black uppercase">
                                                        <ShieldAlert size={12} />
                                                        {t(`KRITIS • SKOR ${u.risk_score}`, `CRITICAL • ${u.risk_score}`)}
                                                    </span>
                                                ) : u.risk_level === 'warning' ? (
                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[10px] font-black uppercase">
                                                        <AlertTriangle size={12} />
                                                        {t(`MULTI-PERANGKAT • ${u.risk_score}`, `MULTI-DEVICE • ${u.risk_score}`)}
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[10px] font-black uppercase">
                                                        <ShieldCheck size={12} />
                                                        {t('AMAN / WAJAR', 'NORMAL')}
                                                    </span>
                                                )}

                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => openUserDetail(u.id)}
                                                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[11px] font-black uppercase tracking-wider transition-colors"
                                                    >
                                                        <Eye size={12} />
                                                        {t('Detail Log', 'Inspect')}
                                                    </button>

                                                    <button
                                                        type="button"
                                                        disabled={actionBusyId === u.id}
                                                        onClick={() => handleToggleWhitelistUser(u, true)}
                                                        title={t(
                                                            'Masukkan ke Whitelist agar tidak masuk log utama (tetap bisa dicek di tab Whitelist)',
                                                            'Move to Whitelist so it hides from main logs (still inspectable in Whitelist tab)'
                                                        )}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500 hover:text-neutral-950 text-[11px] font-black uppercase transition-colors disabled:opacity-50"
                                                    >
                                                        <ShieldCheck size={12} />
                                                        Whitelist
                                                    </button>

                                                    {!u.is_admin && (
                                                        <button
                                                            type="button"
                                                            disabled={actionBusyId === u.id}
                                                            onClick={() => handleToggleBanUser(u)}
                                                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase transition-colors disabled:opacity-50 ${
                                                                u.is_banned
                                                                    ? 'bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500 hover:text-neutral-950'
                                                                    : 'bg-red-500/15 text-red-500 hover:bg-red-500 hover:text-white'
                                                            }`}
                                                        >
                                                            <Ban size={12} />
                                                            {u.is_banned ? t('Unban', 'Unban') : 'Ban'}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Risk Reason Badges */}
                                        {u.risk_reasons.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5">
                                                {u.risk_reasons.map((reason, idx) => (
                                                    <span
                                                        key={idx}
                                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                                            u.risk_level === 'critical'
                                                                ? 'bg-red-500/10 text-red-500 dark:text-red-400 border-red-500/30'
                                                                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                                                        }`}
                                                    >
                                                        <AlertTriangle size={11} className="flex-shrink-0" />
                                                        <span>{reason}</span>
                                                    </span>
                                                ))}
                                            </div>
                                        )}

                                        {/* 4-Column Compact Telemetry Strip */}
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 p-2.5 text-[11px]">
                                            <div>
                                                <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                    {t('IP Aktif (<15m)', 'Live IPs (<15m)')}
                                                </span>
                                                <span
                                                    className={`font-mono font-black ${
                                                        u.active_ips_15m >= 2
                                                            ? 'text-red-500'
                                                            : u.active_ips_15m === 1
                                                            ? 'text-emerald-500'
                                                            : 'text-neutral-500'
                                                    }`}
                                                >
                                                    {u.active_ips_15m} IP Live
                                                </span>
                                            </div>

                                            <div>
                                                <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                    {t('IP Unik (24j / Total)', 'Unique IPs (24h / All)')}
                                                </span>
                                                <span className="font-mono font-black text-neutral-800 dark:text-neutral-200">
                                                    {u.unique_ips_24h} / {u.unique_ips_total} IP
                                                    {u.countries.length > 0 ? ` (${u.countries.join(',')})` : ''}
                                                </span>
                                            </div>

                                            <div>
                                                <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                    {t('Perangkat & OS', 'Devices & OS')}
                                                </span>
                                                <span
                                                    className={`font-mono font-black ${
                                                        u.distinct_os_count >= 2
                                                            ? 'text-amber-500'
                                                            : 'text-neutral-800 dark:text-neutral-200'
                                                    }`}
                                                >
                                                    {u.unique_devices_total} {t('Sesi', 'Devs')} ({u.distinct_os_count} OS)
                                                </span>
                                            </div>

                                            <div>
                                                <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                    {t('Hit Bot / Total Hit', 'Bot Hits / Total')}
                                                </span>
                                                <span
                                                    className={`font-mono font-black ${
                                                        u.automated_hits > 0
                                                            ? 'text-red-500'
                                                            : 'text-neutral-800 dark:text-neutral-200'
                                                    }`}
                                                >
                                                    {u.automated_hits} Bot / {u.total_hits.toLocaleString()}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Active / Recent Devices Chips */}
                                        {u.devices.length > 0 && (
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                                {u.devices.slice(0, 4).map((dev) => {
                                                    const badge = clientBadgeMeta(dev.client_kind, dev.device_type);
                                                    return (
                                                        <div
                                                            key={dev.id}
                                                            className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 text-xs ${
                                                                dev.is_automated
                                                                    ? 'border-red-500/40 bg-red-500/[0.05]'
                                                                    : dev.is_online_15m
                                                                    ? 'border-emerald-500/35 bg-emerald-500/[0.04]'
                                                                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/40'
                                                            }`}
                                                        >
                                                            <div className="min-w-0 flex-1 space-y-1">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <ClientIcon
                                                                        kind={dev.client_kind}
                                                                        deviceType={dev.device_type}
                                                                        size={13}
                                                                    />
                                                                    <span className="font-black text-neutral-900 dark:text-white truncate text-[11px]">
                                                                        {dev.client_label}
                                                                    </span>
                                                                    <span
                                                                        className={`px-1.5 py-0.2 rounded border font-mono text-[9px] font-black ${badge.colorClass}`}
                                                                    >
                                                                        {badge.tag}
                                                                    </span>
                                                                    {dev.is_online_15m && (
                                                                        <span className="px-1.5 py-0.2 rounded bg-emerald-500 text-neutral-950 font-mono text-[9px] font-black">
                                                                            LIVE
                                                                        </span>
                                                                    )}
                                                                </div>

                                                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                                                    <span className="font-bold text-neutral-700 dark:text-neutral-200">
                                                                        IP: {dev.ip_address}
                                                                        {dev.country_code ? ` (${dev.country_code})` : ''}
                                                                    </span>
                                                                    {dev.session_id_hash && (
                                                                        <span>• SID:#{dev.session_id_hash.slice(0, 8)}</span>
                                                                    )}
                                                                    <span>• {dev.total_hits}x hit</span>
                                                                    <span>• {dev.last_seen_local}</span>
                                                                </div>

                                                                {dev.header_signals?.hw_summary && (
                                                                    <div className="text-[9.5px] font-mono text-cyan-500 dark:text-cyan-400 truncate">
                                                                        HW: {dev.header_signals.hw_summary}
                                                                    </div>
                                                                )}

                                                                {dev.forwarded_chain && dev.is_proxy_forwarded && (
                                                                    <div className="text-[9px] font-mono text-amber-500 truncate">
                                                                        Proxy: {dev.forwarded_chain}
                                                                    </div>
                                                                )}
                                                            </div>

                                                            <button
                                                                type="button"
                                                                onClick={() => handleCopy(dev.ip_address, `ip-${dev.id}`)}
                                                                title={t('Salin IP', 'Copy IP')}
                                                                className="p-1.5 rounded bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400 flex-shrink-0"
                                                            >
                                                                {copiedKey === `ip-${dev.id}` ? (
                                                                    <Check size={12} className="text-lime-500" />
                                                                ) : (
                                                                    <Copy size={12} />
                                                                )}
                                                            </button>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* TAB 2: LIVE FORENSIC EVENT STREAM & FORWARDER LOGS */}
            {activeView === 'logs' && (
                <div className="space-y-3">
                    <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-3">
                        <div className="relative">
                            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                type="text"
                                value={logSearch}
                                onChange={(e) => setLogSearch(e.target.value)}
                                placeholder={t(
                                    'Filter log berdasarkan user, IP, endpoint (/v3rnet/api/...), Python, Node.js, User-Agent...',
                                    'Filter logs by user, IP, endpoint, Python, Node.js, User-Agent...'
                                )}
                                className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                            {(
                                [
                                    { key: 'all' as LogCategoryTab, label: t('Semua Log Akses', 'All Access Logs'), Icon: null, iconCls: '' },
                                    { key: 'critical' as LogCategoryTab, label: t('Temuan Kritis Saja', 'Critical Findings Only'), Icon: ShieldAlert, iconCls: 'text-red-500' },
                                    { key: 'clone' as LogCategoryTab, label: t('Clone Web / Spoof Proxy', 'Web Clone / Proxy Spoof'), Icon: Globe, iconCls: 'text-fuchsia-400' },
                                    { key: 'automated' as LogCategoryTab, label: t('Python / Node.js / Forwarder', 'Python / Node.js / Forwarder'), Icon: Bot, iconCls: 'text-rose-500' },
                                    { key: 'sharing' as LogCategoryTab, label: t('Share Akun / Perangkat & IP', 'Account Share / Device & IP'), Icon: Users, iconCls: 'text-amber-500' },
                                ]
                            ).map(({ key: catKey, label, Icon, iconCls }) => (
                                <button
                                    key={catKey}
                                    type="button"
                                    onClick={() => {
                                        setLogCategory(catKey);
                                        fetchSnapshot(catKey, true);
                                    }}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                        logCategory === catKey
                                            ? 'bg-lime-500 text-neutral-950'
                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                    }`}
                                >
                                    {Icon && <Icon size={12} className={logCategory === catKey ? 'text-neutral-950' : iconCls} />}
                                    <span>{label}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200/70 dark:divide-neutral-800">
                        {filteredLogs.length === 0 ? (
                            <div className="py-14 text-center text-xs font-bold text-neutral-500">
                                {t('Belum ada log kejadian pada kategori ini.', 'No forensic events recorded in this category yet.')}
                            </div>
                        ) : (
                            filteredLogs.map((lg) => {
                                const evBadge = eventTypeBadge(lg.event_type, t);
                                const cBadge = clientBadgeMeta(lg.client_kind, lg.device_type);
                                const isExpanded = Boolean(expandedLogIds[lg.id]);

                                return (
                                    <div
                                        key={lg.id}
                                        className={`p-3.5 sm:p-4 space-y-2 transition-colors ${
                                            lg.severity === 'critical'
                                                ? 'bg-red-500/[0.04]'
                                                : lg.severity === 'warning'
                                                ? 'bg-amber-500/[0.03]'
                                                : ''
                                        }`}
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${evBadge.cls}`}>
                                                    {evBadge.label}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => openUserDetail(lg.user_id)}
                                                    className="text-xs font-black text-neutral-900 dark:text-white hover:text-lime-500 underline-offset-2 hover:underline"
                                                >
                                                    {lg.user_name}
                                                </button>
                                                {lg.user_username && (
                                                    <span className="font-mono text-[10px] font-bold text-lime-600 dark:text-lime-400">
                                                        @{lg.user_username}
                                                    </span>
                                                )}
                                                <span
                                                    className={`px-1.5 py-0.2 rounded border font-mono text-[9px] font-black ${cBadge.colorClass}`}
                                                >
                                                    {cBadge.tag}
                                                </span>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    disabled={actionBusyId === lg.user_id}
                                                    onClick={() =>
                                                        handleToggleWhitelistUser(
                                                            {
                                                                id: lg.user_id,
                                                                name: lg.user_name,
                                                                is_whitelisted: false,
                                                                is_admin: lg.user_role === 'admin',
                                                            },
                                                            true
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500 hover:text-neutral-950 text-[9px] font-black uppercase transition-colors disabled:opacity-50"
                                                >
                                                    <ShieldCheck size={10} />
                                                    + Whitelist
                                                </button>

                                                <span className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400">
                                                    {lg.time_local} {tzMeta.abbr}
                                                </span>
                                            </div>
                                        </div>

                                        <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200 leading-relaxed">
                                            {lg.summary}
                                        </p>

                                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                                <span className="font-bold text-neutral-700 dark:text-neutral-300">
                                                    IP: {lg.ip_address}
                                                    {lg.country_code ? ` (${lg.country_code})` : ''}
                                                </span>
                                                <span>• {lg.client_label}</span>
                                                <span className="px-1.5 py-0.2 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                                                    {lg.method} {lg.path}
                                                </span>
                                                {lg.session_id_hash && <span>• SID:#{lg.session_id_hash.slice(0, 8)}</span>}
                                            </div>

                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setExpandedLogIds((prev) => ({ ...prev, [lg.id]: !prev[lg.id] }))
                                                }
                                                className="inline-flex items-center gap-1 text-[10px] font-black text-lime-600 dark:text-lime-400 hover:underline"
                                            >
                                                {isExpanded ? t('Tutup Raw Header', 'Hide Headers') : t('Raw UA & Header', 'Raw UA & Headers')}
                                                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                            </button>
                                        </div>

                                        {isExpanded && (
                                            <div className="mt-2 rounded-lg bg-neutral-950 text-neutral-200 p-3 font-mono text-[10px] space-y-1.5 overflow-x-auto border border-neutral-800">
                                                <div>
                                                    <span className="text-lime-400 font-bold">User-Agent:</span>{' '}
                                                    <span className="break-all">{lg.user_agent || '(kosong / empty)'}</span>
                                                </div>
                                                {lg.forwarded_chain && (
                                                    <div>
                                                        <span className="text-amber-400 font-bold">Proxy / Forwarded Chain:</span>{' '}
                                                        <span className="break-all">{lg.forwarded_chain}</span>
                                                    </div>
                                                )}
                                                {lg.meta && Object.keys(lg.meta).length > 0 && (
                                                    <div>
                                                        <span className="text-cyan-400 font-bold">HTTP Signals:</span>{' '}
                                                        <span className="break-all">{JSON.stringify(lg.meta)}</span>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}

            {/* TAB 3: WHITELISTED ACCOUNTS (HIDDEN FROM MAIN LOGS, STILL INSPECTABLE LIVE) */}
            {activeView === 'whitelist' && (
                <div className="space-y-3">
                    <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 space-y-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                                <div className="flex items-center gap-2">
                                    <ShieldCheck size={16} className="text-cyan-400" />
                                    <h2 className="text-sm font-black uppercase tracking-wider text-neutral-900 dark:text-white">
                                        {t('Daftar Whitelist Monitoring', 'Monitoring Whitelist Directory')}
                                    </h2>
                                </div>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                                    {t(
                                        'Akun di Whitelist (mis. Admin atau user dengan 2 HP / PC+HP pribadi) tidak masuk ke Live Log & Alert utama, namun perangkat dan riwayat IP mereka tetap bisa dicek kapan saja lewat Detail Log.',
                                        'Whitelisted accounts (e.g. Admin or approved personal 2-device users) do not clutter main Live Logs or Alerts, while their live devices & IPs remain inspectable anytime.'
                                    )}
                                </p>
                            </div>
                        </div>

                        {/* Quick Add User to Whitelist with Custom Note */}
                        {(data?.users || []).length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1 border-t border-neutral-200/70 dark:border-neutral-800">
                                <select
                                    value={quickAddUserId}
                                    onChange={(e) => setQuickAddUserId(e.target.value)}
                                    className="sm:col-span-4 px-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-bold text-neutral-800 dark:text-neutral-200 outline-none"
                                >
                                    <option value="">{t('-- Pilih Akun untuk Di-Whitelist --', '-- Select User to Whitelist --')}</option>
                                    {(data?.users || []).map((u) => (
                                        <option key={u.id} value={String(u.id)}>
                                            {u.name} {u.username ? `(@${u.username})` : ''} — {u.role.toUpperCase()}
                                        </option>
                                    ))}
                                </select>

                                <input
                                    type="text"
                                    value={quickAddNote}
                                    onChange={(e) => setQuickAddNote(e.target.value)}
                                    placeholder={t(
                                        'Catatan opsional (contoh: Laptop + iPhone pribadi)...',
                                        'Optional note (e.g. Personal Laptop + iPhone)...'
                                    )}
                                    className="sm:col-span-5 px-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                                />

                                <button
                                    type="button"
                                    disabled={!quickAddUserId || actionBusyId !== null}
                                    onClick={async () => {
                                        const picked = (data?.users || []).find((x) => String(x.id) === quickAddUserId);
                                        if (!picked) return;
                                        await handleToggleWhitelistUser(
                                            picked,
                                            true,
                                            quickAddNote.trim() || 'Diizinkan Multi-Device Pribadi (PC + HP)'
                                        );
                                        setQuickAddUserId('');
                                        setQuickAddNote('');
                                    }}
                                    className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-colors disabled:opacity-40"
                                >
                                    <ShieldCheck size={14} />
                                    {t('Tambah Whitelist', 'Add to Whitelist')}
                                </button>
                            </div>
                        )}

                        <div className="relative">
                            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                type="text"
                                value={whitelistSearch}
                                onChange={(e) => setWhitelistSearch(e.target.value)}
                                placeholder={t(
                                    'Cari akun whitelist, @username, catatan, IP, perangkat...',
                                    'Search whitelisted user, @username, note, IP, device...'
                                )}
                                className="w-full pl-10 pr-4 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>
                    </div>

                    {filteredWhitelistedUsers.length === 0 ? (
                        <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 py-14 text-center text-xs font-bold text-neutral-500">
                            {t('Belum ada akun di daftar Whitelist.', 'No accounts in Whitelist yet.')}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {filteredWhitelistedUsers.map((u) => (
                                <div
                                    key={u.id}
                                    className="rounded-xl border border-cyan-500/35 bg-white dark:bg-neutral-900 p-3.5 sm:p-4 space-y-3"
                                >
                                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                        <div className="flex items-start gap-3 min-w-0">
                                            <div className="relative flex-shrink-0">
                                                <div className="w-11 h-11 rounded-xl bg-neutral-200 dark:bg-neutral-800 border border-cyan-500/40 flex items-center justify-center font-black text-sm uppercase text-neutral-800 dark:text-white overflow-hidden">
                                                    {u.avatar_url ? (
                                                        <img src={u.avatar_url} alt={u.name} className="w-full h-full object-cover" />
                                                    ) : (
                                                        (u.name || 'U').slice(0, 2)
                                                    )}
                                                </div>
                                                {u.is_online_15m && (
                                                    <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-white dark:border-neutral-900" />
                                                )}
                                            </div>

                                            <div className="min-w-0 flex-1 space-y-1">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <h3 className="text-sm font-black text-neutral-900 dark:text-white truncate">
                                                        {u.name}
                                                    </h3>
                                                    {u.username && (
                                                        <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[10px] font-bold text-lime-500">
                                                            @{u.username}
                                                        </span>
                                                    )}
                                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-500 dark:text-cyan-400 text-[9px] font-black uppercase">
                                                        WHITELISTED
                                                    </span>
                                                    <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[9px] font-black uppercase text-neutral-500">
                                                        {u.role}
                                                    </span>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                                                    <span>{u.email}</span>
                                                    <span>•</span>
                                                    <span>
                                                        {t('Akses Terakhir:', 'Last Seen:')}{' '}
                                                        <strong className="text-neutral-700 dark:text-neutral-200">{u.last_seen_local}</strong>
                                                    </span>
                                                </div>

                                                {editingNoteId === u.id ? (
                                                    <div className="flex items-center gap-1.5 pt-1 max-w-md">
                                                        <input
                                                            type="text"
                                                            value={editingNoteVal}
                                                            onChange={(e) => setEditingNoteVal(e.target.value)}
                                                            placeholder={t('Catatan whitelist...', 'Whitelist note...')}
                                                            className="flex-1 px-2.5 py-1 rounded bg-neutral-50 dark:bg-neutral-950 border border-cyan-500/50 text-xs outline-none"
                                                        />
                                                        <button
                                                            type="button"
                                                            disabled={actionBusyId === u.id}
                                                            onClick={async () => {
                                                                await handleToggleWhitelistUser(u, true, editingNoteVal.trim());
                                                                setEditingNoteId(null);
                                                            }}
                                                            className="px-2.5 py-1 rounded bg-lime-500 text-neutral-950 text-[10px] font-black uppercase"
                                                        >
                                                            {t('Simpan', 'Save')}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setEditingNoteId(null)}
                                                            className="px-2 py-1 rounded bg-neutral-200 dark:bg-neutral-800 text-[10px] font-bold"
                                                        >
                                                            {t('Batal', 'Cancel')}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-[10px] font-bold text-cyan-600 dark:text-cyan-300">
                                                            <CheckCircle2 size={11} />
                                                            {u.whitelist_note || t('Diizinkan Multi-Device Pribadi', 'Approved Personal Multi-Device')}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setEditingNoteId(u.id);
                                                                setEditingNoteVal(u.whitelist_note || '');
                                                            }}
                                                            className="text-[10px] font-bold text-lime-500 hover:underline"
                                                        >
                                                            {t('Ubah Catatan', 'Edit Note')}
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => openUserDetail(u.id)}
                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[11px] font-black uppercase tracking-wider transition-colors"
                                            >
                                                <Eye size={12} />
                                                {t('Detail Log', 'Inspect')}
                                            </button>

                                            <button
                                                type="button"
                                                disabled={actionBusyId === u.id}
                                                onClick={() => handleToggleWhitelistUser(u, false)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-amber-500/20 text-neutral-700 dark:text-neutral-300 hover:text-amber-500 text-[11px] font-black uppercase transition-colors disabled:opacity-50"
                                            >
                                                <Trash2 size={12} />
                                                {t('Keluarkan Whitelist', 'Remove Whitelist')}
                                            </button>
                                        </div>
                                    </div>

                                    {/* 4-Column Telemetry Strip (still tracked silently!) */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 p-2.5 text-[11px]">
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('Sesi Aktif (<15m)', 'Live Sessions (<15m)')}
                                            </span>
                                            <span className="font-mono font-black text-emerald-500">
                                                {u.active_ips_15m} {t('Sesi Live', 'Live')}
                                            </span>
                                        </div>
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('IP Unik (24j / Total)', 'Unique IPs (24h / All)')}
                                            </span>
                                            <span className="font-mono font-black text-neutral-800 dark:text-neutral-200">
                                                {u.unique_ips_24h} / {u.unique_ips_total} IP
                                                {u.countries.length > 0 ? ` (${u.countries.join(',')})` : ''}
                                            </span>
                                        </div>
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('Sesi & OS', 'Sessions & OS')}
                                            </span>
                                            <span className="font-mono font-black text-neutral-800 dark:text-neutral-200">
                                                {u.unique_devices_total} {t('Sesi', 'Sessions')} ({u.distinct_os_count} OS)
                                            </span>
                                        </div>
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('Hit Bot / Total Hit', 'Bot Hits / Total')}
                                            </span>
                                            <span className={`font-mono font-black ${u.automated_hits > 0 ? 'text-red-500' : 'text-neutral-800 dark:text-neutral-200'}`}>
                                                {u.automated_hits} Bot / {u.total_hits.toLocaleString()}
                                            </span>
                                        </div>
                                    </div>

                                    {u.devices.length > 0 && (
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                            {u.devices.slice(0, 4).map((dev) => {
                                                const badge = clientBadgeMeta(dev.client_kind, dev.device_type);
                                                return (
                                                    <div
                                                        key={dev.id}
                                                        className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 text-xs ${
                                                            dev.is_online_15m
                                                                ? 'border-emerald-500/35 bg-emerald-500/[0.04]'
                                                                : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/40'
                                                        }`}
                                                    >
                                                        <div className="min-w-0 flex-1 space-y-1">
                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                <ClientIcon kind={dev.client_kind} deviceType={dev.device_type} size={13} />
                                                                <span className="font-black text-neutral-900 dark:text-white truncate text-[11px]">
                                                                    {dev.client_label}
                                                                </span>
                                                                <span className={`px-1.5 py-0.2 rounded border font-mono text-[9px] font-black ${badge.colorClass}`}>
                                                                    {badge.tag}
                                                                </span>
                                                                {dev.is_online_15m && (
                                                                    <span className="px-1.5 py-0.2 rounded bg-emerald-500 text-neutral-950 font-mono text-[9px] font-black">
                                                                        LIVE
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                                                <span className="font-bold text-neutral-700 dark:text-neutral-200">
                                                                    IP: {dev.ip_address}
                                                                    {dev.country_code ? ` (${dev.country_code})` : ''}
                                                                </span>
                                                                <span>• {dev.total_hits}x hit</span>
                                                                <span>• {dev.last_seen_local}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* TAB 4: BANNED ACCOUNTS DIRECTORY (ISOLATED FROM RADAR & LIVE LOGS, FORENSICS PRESERVED) */}
            {activeView === 'banned' && (
                <div className="space-y-3">
                    <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 space-y-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                                <div className="flex items-center gap-2">
                                    <Ban size={16} className="text-red-500" />
                                    <h2 className="text-sm font-black uppercase tracking-wider text-neutral-900 dark:text-white">
                                        {t('Daftar Akun Dibanned', 'Banned Accounts Directory')}
                                    </h2>
                                </div>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                                    {t(
                                        'Akun yang dibanned dipisahkan dari Radar utama & Live Log, namun seluruh bukti perangkat, IP, dan log forensik tetap tersimpan untuk dicek lewat Detail Log atau dibuka ban-nya kapan saja.',
                                        'Banned accounts are isolated from the active radar and main live logs, while preserving their recorded devices, IPs, and forensic logs for inspection or unbanning anytime.'
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className="relative">
                            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                type="text"
                                value={bannedSearch}
                                onChange={(e) => setBannedSearch(e.target.value)}
                                placeholder={t(
                                    'Cari akun dibanned, @username, alasan ban, IP, perangkat...',
                                    'Search banned user, @username, ban reason, IP, device...'
                                )}
                                className="w-full pl-10 pr-4 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-red-500"
                            />
                        </div>
                    </div>

                    {filteredBannedUsers.length === 0 ? (
                        <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 py-14 text-center text-xs font-bold text-neutral-500">
                            {t('Belum ada akun yang dibanned.', 'No banned accounts.')}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {filteredBannedUsers.map((u) => (
                                <div
                                    key={u.id}
                                    className="rounded-xl border border-red-500/45 bg-white dark:bg-neutral-900 p-3.5 sm:p-4 space-y-3 shadow-sm shadow-red-500/5"
                                >
                                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                        <div className="flex items-start gap-3 min-w-0">
                                            <div className="relative flex-shrink-0">
                                                <div className="w-11 h-11 rounded-xl bg-red-500/10 border border-red-500/40 flex items-center justify-center font-black text-sm uppercase text-red-600 dark:text-red-400 overflow-hidden">
                                                    {u.avatar_url ? (
                                                        <img src={u.avatar_url} alt={u.name} className="w-full h-full object-cover" />
                                                    ) : (
                                                        (u.name || 'U').slice(0, 2)
                                                    )}
                                                </div>
                                            </div>

                                            <div className="min-w-0 flex-1 space-y-1">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <h3 className="text-sm font-black text-neutral-900 dark:text-white truncate">
                                                        {u.name}
                                                    </h3>
                                                    {u.username && (
                                                        <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[10px] font-bold text-lime-500">
                                                            @{u.username}
                                                        </span>
                                                    )}
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 text-white text-[9px] font-black uppercase">
                                                        <Ban size={10} />
                                                        BANNED
                                                    </span>
                                                    <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[9px] font-black uppercase text-neutral-500">
                                                        {u.role}
                                                    </span>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                                                    <span>{u.email}</span>
                                                    {u.banned_at_local && (
                                                        <>
                                                            <span>•</span>
                                                            <span>
                                                                {t('Dibanned:', 'Banned At:')}{' '}
                                                                <strong className="text-red-500 dark:text-red-400">
                                                                    {u.banned_at_local} {tzMeta.abbr}
                                                                </strong>
                                                            </span>
                                                        </>
                                                    )}
                                                    <span>•</span>
                                                    <span>
                                                        {t('Akses Terakhir:', 'Last Seen:')}{' '}
                                                        <strong className="text-neutral-700 dark:text-neutral-200">{u.last_seen_local}</strong>
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => openUserDetail(u.id)}
                                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[11px] font-black uppercase tracking-wider transition-colors"
                                            >
                                                <Eye size={12} />
                                                {t('Detail Log', 'Inspect')}
                                            </button>

                                            {!u.is_admin && (
                                                <button
                                                    type="button"
                                                    disabled={actionBusyId === u.id}
                                                    onClick={() => handleToggleBanUser(u)}
                                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500 hover:text-neutral-950 text-[11px] font-black uppercase tracking-wider transition-colors disabled:opacity-50"
                                                >
                                                    <CheckCircle2 size={12} />
                                                    {t('Unban', 'Unban')}
                                                </button>
                                            )}

                                            <button
                                                type="button"
                                                disabled={actionBusyId === u.id}
                                                onClick={() => handleResetUserLogs(u.id, u.name)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-amber-500/20 text-neutral-700 dark:text-neutral-300 hover:text-amber-500 text-[11px] font-black uppercase transition-colors disabled:opacity-50"
                                            >
                                                <RotateCcw size={12} />
                                                {t('Reset Log', 'Reset Logs')}
                                            </button>
                                        </div>
                                    </div>

                                    {/* Ban Reason Box + Historical Risk Badges */}
                                    <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs space-y-1.5">
                                        <div className="flex items-start gap-2 text-red-600 dark:text-red-300">
                                            <ShieldAlert size={14} className="flex-shrink-0 mt-0.5 text-red-500" />
                                            <div>
                                                <span className="font-black uppercase text-[10px] tracking-wider mr-1.5">
                                                    {t('Alasan Ban:', 'Ban Reason:')}
                                                </span>
                                                <span className="font-bold">
                                                    {u.ban_reason ||
                                                        t(
                                                            'Akun dibanned oleh Administrator.',
                                                            'Account banned by Administrator.'
                                                        )}
                                                </span>
                                            </div>
                                        </div>

                                        {u.risk_reasons.length > 0 && (
                                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                                                {u.risk_reasons.map((reason, idx) => (
                                                    <span
                                                        key={idx}
                                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-[10px] font-black text-red-600 dark:text-red-300"
                                                    >
                                                        {reason}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {/* 4-Column Forensic Telemetry Strip */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 p-2.5 text-[11px]">
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('Skor Risiko Terakhir', 'Last Risk Score')}
                                            </span>
                                            <span
                                                className={`font-mono font-black ${
                                                    u.risk_level === 'critical'
                                                        ? 'text-red-500'
                                                        : u.risk_level === 'warning'
                                                        ? 'text-amber-500'
                                                        : 'text-neutral-700 dark:text-neutral-300'
                                                }`}
                                            >
                                                {u.risk_score} / 100 ({u.risk_level.toUpperCase()})
                                            </span>
                                        </div>
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('IP Unik (24j / Total)', 'Unique IPs (24h / All)')}
                                            </span>
                                            <span className="font-mono font-black text-neutral-800 dark:text-neutral-200">
                                                {u.unique_ips_24h} / {u.unique_ips_total} IP
                                                {u.countries.length > 0 ? ` (${u.countries.join(',')})` : ''}
                                            </span>
                                        </div>
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('Sesi & OS', 'Sessions & OS')}
                                            </span>
                                            <span className="font-mono font-black text-neutral-800 dark:text-neutral-200">
                                                {u.unique_devices_total} {t('Sesi', 'Sessions')} ({u.distinct_os_count} OS)
                                            </span>
                                        </div>
                                        <div>
                                            <span className="text-[9px] font-black uppercase text-neutral-400 block">
                                                {t('Hit Bot / Total Hit', 'Bot Hits / Total')}
                                            </span>
                                            <span
                                                className={`font-mono font-black ${
                                                    u.automated_hits > 0 ? 'text-red-500' : 'text-neutral-800 dark:text-neutral-200'
                                                }`}
                                            >
                                                {u.automated_hits} Bot / {u.total_hits.toLocaleString()}
                                            </span>
                                        </div>
                                    </div>

                                    {u.devices.length > 0 && (
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                            {u.devices.slice(0, 4).map((dev) => {
                                                const badge = clientBadgeMeta(dev.client_kind, dev.device_type);
                                                return (
                                                    <div
                                                        key={dev.id}
                                                        className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-950/40 p-2.5 flex items-start justify-between gap-2 text-xs"
                                                    >
                                                        <div className="min-w-0 flex-1 space-y-1">
                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                <ClientIcon kind={dev.client_kind} deviceType={dev.device_type} size={13} />
                                                                <span className="font-black text-neutral-900 dark:text-white truncate text-[11px]">
                                                                    {dev.client_label}
                                                                </span>
                                                                <span className={`px-1.5 py-0.2 rounded border font-mono text-[9px] font-black ${badge.colorClass}`}>
                                                                    {badge.tag}
                                                                </span>
                                                            </div>
                                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                                                <span className="font-bold text-neutral-700 dark:text-neutral-200">
                                                                    IP: {dev.ip_address}
                                                                    {dev.country_code ? ` (${dev.country_code})` : ''}
                                                                </span>
                                                                <span>• {dev.total_hits}x hit</span>
                                                                <span>• {dev.last_seen_local}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* PER-USER FORENSIC DRILLDOWN MODAL / MOBILE BOTTOM SHEET */}
            {detailModalOpen && (
                <div
                    className="fixed inset-0 z-[260] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
                    onClick={() => setDetailModalOpen(false)}
                >
                    <div
                        className="w-full sm:max-w-4xl max-h-[92dvh] rounded-t-2xl sm:rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col overflow-hidden shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <ShieldAlert size={16} className="text-lime-500 flex-shrink-0" />
                                    <h3 className="text-sm sm:text-base font-black text-neutral-900 dark:text-white truncate">
                                        {userDetail?.user?.name || t('Memuat Detail...', 'Loading Detail...')}
                                    </h3>
                                    {userDetail?.user?.username && (
                                        <span className="font-mono text-xs font-bold text-lime-500">
                                            @{userDetail.user.username}
                                        </span>
                                    )}
                                    {userDetail?.user?.is_banned && (
                                        <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[9px] font-black uppercase">
                                            BANNED
                                        </span>
                                    )}
                                    {userDetail?.user?.is_whitelisted && (
                                        <span className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-400 text-[9px] font-black uppercase">
                                            WHITELISTED
                                        </span>
                                    )}
                                </div>
                                {userDetail?.user && (
                                    <p className="text-[11px] font-mono text-neutral-500 truncate mt-0.5">
                                        {userDetail.user.email} • {userDetail.devices.length} {t('perangkat/IP', 'devices/IPs')} •{' '}
                                        {userDetail.logs.length} {t('log kejadian', 'event logs')}
                                    </p>
                                )}
                            </div>

                            <div className="flex items-center gap-1.5 flex-shrink-0">
                                {userDetail?.user && (
                                    <>
                                        <button
                                            type="button"
                                            disabled={actionBusyId === userDetail.user.id}
                                            onClick={() =>
                                                handleToggleWhitelistUser(
                                                    userDetail.user,
                                                    !userDetail.user.is_whitelisted
                                                )
                                            }
                                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase transition-colors ${
                                                userDetail.user.is_whitelisted
                                                    ? 'bg-cyan-500 text-neutral-950 hover:bg-cyan-400'
                                                    : 'bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500 hover:text-neutral-950'
                                            }`}
                                        >
                                            <ShieldCheck size={12} />
                                            <span className="hidden sm:inline">
                                                {userDetail.user.is_whitelisted
                                                    ? t('Hapus Whitelist', 'Unwhitelist')
                                                    : 'Whitelist'}
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            disabled={actionBusyId === userDetail.user.id}
                                            onClick={() =>
                                                handleResetUserLogs(userDetail.user.id, userDetail.user.name)
                                            }
                                            title={t('Reset riwayat perangkat user ini', 'Reset device history')}
                                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-amber-500/20 text-neutral-700 dark:text-neutral-300 text-[11px] font-bold transition-colors"
                                        >
                                            <RotateCcw size={12} />
                                            <span className="hidden sm:inline">{t('Reset Log', 'Reset')}</span>
                                        </button>

                                        {!userDetail.user.is_admin && (
                                            <button
                                                type="button"
                                                disabled={actionBusyId === userDetail.user.id}
                                                onClick={() => handleToggleBanUser(userDetail.user)}
                                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase transition-colors ${
                                                    userDetail.user.is_banned
                                                        ? 'bg-emerald-500 text-neutral-950'
                                                        : 'bg-red-600 text-white hover:bg-red-500'
                                                }`}
                                            >
                                                <Ban size={12} />
                                                {userDetail.user.is_banned ? 'Unban' : 'Ban User'}
                                            </button>
                                        )}
                                    </>
                                )}

                                <button
                                    type="button"
                                    onClick={() => setDetailModalOpen(false)}
                                    className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-500 hover:text-white"
                                >
                                    <X size={16} />
                                </button>
                            </div>
                        </div>

                        {/* Modal Scrollable Body */}
                        <div className="p-4 overflow-y-auto space-y-5 flex-1">
                            {detailLoading ? (
                                <div className="py-16 flex items-center justify-center gap-2 text-xs font-bold text-neutral-500">
                                    <Loader2 size={16} className="animate-spin text-lime-500" />
                                    {t('Memuat forensik perangkat & log akses...', 'Loading device forensics & access logs...')}
                                </div>
                            ) : userDetail ? (
                                <>
                                    {/* Section 1: All Fingerprinted Devices & IPs */}
                                    <div className="space-y-2.5">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5">
                                            <Cpu size={14} className="text-lime-500" />
                                            {t(
                                                `Daftar Semua Perangkat, IP & Script (${userDetail.devices.length})`,
                                                `All Detected Devices, IPs & Scripts (${userDetail.devices.length})`
                                            )}
                                        </h4>

                                        {userDetail.devices.length === 0 ? (
                                            <div className="py-6 text-center text-xs text-neutral-500">
                                                {t('Belum ada perangkat terekam.', 'No devices recorded yet.')}
                                            </div>
                                        ) : (
                                            <div className="space-y-2">
                                                {userDetail.devices.map((d) => {
                                                    const badge = clientBadgeMeta(d.client_kind, d.device_type);
                                                    const exp = Boolean(expandedDeviceIds[d.id]);
                                                    return (
                                                        <div
                                                            key={d.id}
                                                            className={`rounded-xl border p-3 space-y-2 ${
                                                                d.is_automated
                                                                    ? 'border-red-500/50 bg-red-500/[0.05]'
                                                                    : d.is_online_15m
                                                                    ? 'border-emerald-500/40 bg-emerald-500/[0.04]'
                                                                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/60'
                                                            }`}
                                                        >
                                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <ClientIcon
                                                                        kind={d.client_kind}
                                                                        deviceType={d.device_type}
                                                                        size={14}
                                                                    />
                                                                    <span className="text-xs font-black text-neutral-900 dark:text-white">
                                                                        {d.client_label}
                                                                    </span>
                                                                    <span
                                                                        className={`px-1.5 py-0.5 rounded border font-mono text-[9px] font-black ${badge.colorClass}`}
                                                                    >
                                                                        {badge.tag}
                                                                    </span>
                                                                    {d.is_online_15m && (
                                                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-neutral-950 font-mono text-[9px] font-black">
                                                                            LIVE
                                                                        </span>
                                                                    )}
                                                                </div>

                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        setExpandedDeviceIds((p) => ({
                                                                            ...p,
                                                                            [d.id]: !p[d.id],
                                                                        }))
                                                                    }
                                                                    className="text-[10px] font-black text-lime-500 hover:underline inline-flex items-center gap-1"
                                                                >
                                                                    {exp ? 'Tutup UA' : 'Raw UA & Header'}
                                                                    {exp ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                                                </button>
                                                            </div>

                                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                                                <div>
                                                                    <span className="block text-[9px] uppercase text-neutral-400">IP Address</span>
                                                                    <strong className="text-neutral-800 dark:text-neutral-200">
                                                                        {d.ip_address} {d.country_code ? `(${d.country_code})` : ''}
                                                                    </strong>
                                                                </div>
                                                                <div>
                                                                    <span className="block text-[9px] uppercase text-neutral-400">Session Cookie ID</span>
                                                                    <strong className="text-neutral-800 dark:text-neutral-200">
                                                                        {d.session_id_hash ? `#${d.session_id_hash.slice(0, 10)}` : '-'}
                                                                    </strong>
                                                                </div>
                                                                <div>
                                                                    <span className="block text-[9px] uppercase text-neutral-400">Total / API Hits</span>
                                                                    <strong className="text-neutral-800 dark:text-neutral-200">
                                                                        {d.total_hits.toLocaleString()} / {d.api_hits.toLocaleString()} API
                                                                    </strong>
                                                                </div>
                                                                <div>
                                                                    <span className="block text-[9px] uppercase text-neutral-400">Pertama → Terakhir</span>
                                                                    <strong className="text-neutral-800 dark:text-neutral-200">
                                                                        {d.last_seen_local}
                                                                    </strong>
                                                                </div>
                                                            </div>

                                                            {d.header_signals?.hw_summary && (
                                                                <div className="text-[10px] font-mono text-cyan-500 dark:text-cyan-400">
                                                                    Hardware Signature:{' '}
                                                                    <span className="font-bold">{d.header_signals.hw_summary}</span>
                                                                </div>
                                                            )}

                                                            {d.last_route && (
                                                                <div className="text-[10px] font-mono text-neutral-400">
                                                                    Endpoint Terakhir:{' '}
                                                                    <span className="text-lime-500 font-bold">
                                                                        {d.last_method || 'GET'} {d.last_route}
                                                                    </span>
                                                                </div>
                                                            )}

                                                            {exp && (
                                                                <div className="rounded-lg bg-neutral-950 text-neutral-200 p-2.5 font-mono text-[10px] space-y-1 overflow-x-auto border border-neutral-800">
                                                                    <div>
                                                                        <span className="text-lime-400 font-bold">User-Agent:</span>{' '}
                                                                        <span className="break-all">{d.user_agent || '(empty)'}</span>
                                                                    </div>
                                                                    {d.forwarded_chain && (
                                                                        <div>
                                                                            <span className="text-amber-400 font-bold">Forwarded Chain:</span>{' '}
                                                                            <span className="break-all">{d.forwarded_chain}</span>
                                                                        </div>
                                                                    )}
                                                                    <div>
                                                                        <span className="text-cyan-400 font-bold">Signals:</span>{' '}
                                                                        <span className="break-all">
                                                                            {JSON.stringify(d.header_signals || {})}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>

                                    {/* Section 2: Chronological Forensic Events for this User */}
                                    <div className="space-y-2.5">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5">
                                            <Network size={14} className="text-cyan-400" />
                                            {t(
                                                `Kronologi Kejadian Akun Ini (${userDetail.logs.length})`,
                                                `Chronological Events for This Account (${userDetail.logs.length})`
                                            )}
                                        </h4>

                                        <div className="space-y-1.5">
                                            {userDetail.logs.map((lg) => {
                                                const evB = eventTypeBadge(lg.event_type, t);
                                                return (
                                                    <div
                                                        key={lg.id}
                                                        className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 p-2.5 text-xs space-y-1"
                                                    >
                                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${evB.cls}`}>
                                                                {evB.label}
                                                            </span>
                                                            <span className="font-mono text-[10px] text-neutral-400">
                                                                {lg.time_local} {tzMeta.abbr}
                                                            </span>
                                                        </div>
                                                        <p className="font-bold text-neutral-800 dark:text-neutral-200">
                                                            {lg.summary}
                                                        </p>
                                                        <div className="text-[10px] font-mono text-neutral-500">
                                                            IP: {lg.ip_address} • {lg.client_label} • {lg.method} {lg.path}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </>
                            ) : null}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

AdminMonitoringPage.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
