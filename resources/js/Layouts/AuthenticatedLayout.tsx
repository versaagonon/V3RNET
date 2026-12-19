import { useState, useEffect, PropsWithChildren, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, usePage } from '@inertiajs/react';
import axios from 'axios';
import {
    LayoutDashboard,
    Smartphone,
    Terminal,
    Globe,
    Radar,
    BarChart3,
    Users,
    LogOut,
    User as UserIcon,
    UserCog,
    Menu,
    X,
    Sun,
    Moon,
    ChevronDown,
    ChevronUp,
    Database,
    Megaphone,
    ShieldAlert,
    Wrench,
    Send,
    FolderOpen,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import ApplicationLogo from '@/Components/ApplicationLogo';
import PwaControls from '@/Components/PwaControls';
import NotificationBellModal from '@/Components/NotificationBellModal';
import LanguageSwitcher from '@/Components/LanguageSwitcher';
import { LiquidGlass } from '@liquidglass/react';
import { useLang } from '@/lib/i18n';
import { syncThemeColorMeta } from '@/lib/pwa';

function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export default function Authenticated({ children, header }: PropsWithChildren<{ header?: ReactNode }>) {
    const page = usePage();
    const user = (page.props as any)?.auth?.user as any;
    const siteLinks = (page.props as any)?.site_links || {
        community_url: 'https://t.me/+dKKBQ4CTVvRlNjA1',
        admin_username: 'V3rGGG',
        admin_handle: '@V3rGGG',
        admin_url: 'https://t.me/V3rGGG',
    };
    const currentPath = ((page.url || '') as string).split('?')[0];
    const { t } = useLang();
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [isMounted, setIsMounted] = useState(false);
    const [showMobileAccount, setShowMobileAccount] = useState(false);

    const isAdminUser = Boolean(user?.is_admin);
    const canAccessPrefixTracker = Boolean(isAdminUser || user?.role === 'vvip');
    const isAnalyticsRouteActive = currentPath.startsWith('/prefix-analytics');
    const isPrefixRouteActive = Boolean(
        route().current('ranges') || route().current('prefix-tracker') || isAnalyticsRouteActive
    );
    const isToolsRouteActive = Boolean(route().current('extractor'));

    const [openDesktopGroup, setOpenDesktopGroup] = useState<'prefix-group' | 'tools-group' | null>(() =>
        isToolsRouteActive ? 'tools-group' : isPrefixRouteActive ? 'prefix-group' : null
    );
    const [collapsedPopupGroup, setCollapsedPopupGroup] = useState<'prefix-group' | 'tools-group' | null>(null);
    const [mobileBranchGroup, setMobileBranchGroup] = useState<'prefix-group' | 'tools-group' | null>(null);
    const [bannedNotice, setBannedNotice] = useState<{ reason: string; banned_at?: string | null } | null>(
        user?.is_banned
            ? { reason: user?.ban_reason || 'Akun Anda telah dibanned oleh Administrator.', banned_at: null }
            : null
    );

    useEffect(() => {
        if (!user?.id) return;

        let cancelled = false;
        const triggerBanned = (reason?: string, bannedAt?: string | null) => {
            if (cancelled) return;
            setBannedNotice({
                reason: reason || t('Akun Anda telah dibanned oleh Administrator.', 'Your account has been banned by an Administrator.'),
                banned_at: bannedAt || null,
            });
        };

        const checkAccountStatus = async () => {
            try {
                await axios.get(route('v3rnet.api.account-status'));
            } catch (err: any) {
                const data = err?.response?.data;
                if (err?.response?.status === 403 && data?.banned) {
                    triggerBanned(data.ban_reason, data.banned_at);
                }
            }
        };

        const interceptorId = axios.interceptors.response.use(
            (res) => res,
            (err) => {
                const data = err?.response?.data;
                if (err?.response?.status === 403 && data?.banned) {
                    triggerBanned(data.ban_reason, data.banned_at);
                }
                return Promise.reject(err);
            }
        );

        const interval = setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                checkAccountStatus();
            }
        }, 20000);

        const onWake = () => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                checkAccountStatus();
            }
        };
        document.addEventListener('visibilitychange', onWake);
        window.addEventListener('focus', onWake);

        return () => {
            cancelled = true;
            axios.interceptors.response.eject(interceptorId);
            clearInterval(interval);
            document.removeEventListener('visibilitychange', onWake);
            window.removeEventListener('focus', onWake);
        };
    }, [user?.id]);

    useEffect(() => {
        setIsMounted(true);
        const savedTheme = localStorage.getItem('theme');
        const dark = savedTheme !== 'light';
        setIsDarkMode(dark);
        syncThemeColorMeta(dark);

        const handleResize = () => {
            if (window.innerWidth < 1024) {
                setIsSidebarOpen(false);
                setCollapsedPopupGroup(null);
            } else {
                setIsSidebarOpen(true);
                setShowMobileAccount(false);
                setMobileBranchGroup(null);
            }
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setMobileBranchGroup(null);
                setCollapsedPopupGroup(null);
                setShowMobileAccount(false);
            }
        };

        handleResize();
        window.addEventListener('resize', handleResize);
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('resize', handleResize);
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    useEffect(() => {
        if (isToolsRouteActive) {
            setOpenDesktopGroup('tools-group');
        } else if (isPrefixRouteActive) {
            setOpenDesktopGroup('prefix-group');
        }
    }, [isPrefixRouteActive, isToolsRouteActive]);

    const toggleTheme = () => {
        const newTheme = !isDarkMode;
        setIsDarkMode(newTheme);
        localStorage.setItem('theme', newTheme ? 'dark' : 'light');
        syncThemeColorMeta(newTheme);
    };

    const prefixChildren: {
        name: string;
        desc: string;
        icon: typeof Globe;
        href: string;
        active: boolean;
        badge: string;
    }[] = [
        {
            name: t('List Prefix', 'List Prefix'),
            desc: t('Direktori Prefix Global', 'Global Prefix Directory'),
            icon: Globe,
            href: route('ranges'),
            active: Boolean(route().current('ranges')),
            badge: '',
        },
    ];

    if (canAccessPrefixTracker) {
        prefixChildren.push({
            name: t('Prefix Tracker', 'Prefix Tracker'),
            desc: t('Auto Standby 5 Detik', '5-Second Auto Standby'),
            icon: Radar,
            href: route('prefix-tracker'),
            active: Boolean(route().current('prefix-tracker')),
            badge: '5S',
        });
    }

    if (isAdminUser) {
        prefixChildren.push({
            name: t('Pola Jam OTP', 'Time Pattern'),
            desc: t('Analisa Jam & Probabilitas OTP', 'Active Hours & OTP Probability'),
            icon: BarChart3,
            href: '/prefix-analytics',
            active: isAnalyticsRouteActive,
            badge: 'PROB',
        });
    }

    const toolsChildren: typeof prefixChildren = [
        {
            name: t('TG Extractor', 'TG Extractor'),
            desc: t('Scrape Nomor & Username Telegram', 'Scrape Telegram Numbers & Usernames'),
            icon: Database,
            href: route('extractor'),
            active: Boolean(route().current('extractor')),
            badge: 'NEW',
        },
    ];

    if (isAdminUser) {
        toolsChildren.push({
            name: t('Arsip Extractor', 'Extractor Archives'),
            desc: t('Folder & Tabel Hasil Scrape (Admin)', 'Scrape Archive Folder & Table (Admin)'),
            icon: FolderOpen,
            href: route('extractor.archives'),
            active: Boolean(route().current('extractor.archives')),
            badge: 'ADMIN',
        });
    }

    const navItems: {
        key?: 'prefix-group' | 'tools-group';
        name: string;
        shortName: string;
        icon: typeof Globe;
        href: string;
        active: boolean;
        badge: string;
        isCenterOrb?: boolean;
        children?: typeof prefixChildren;
    }[] = [
        { name: t('Beranda', 'Dashboard'), shortName: t('Beranda', 'Home'), icon: LayoutDashboard, href: route('dashboard'), active: Boolean(route().current('dashboard')), badge: '' },
        { name: t('Konsol Live', 'Console'), shortName: t('Konsol', 'Live'), icon: Terminal, href: route('console'), active: Boolean(route().current('console')), badge: 'LIVE' },
        { name: t('Ambil Nomor', 'Get Number'), shortName: t('Nomor', 'Get #'), icon: Smartphone, href: route('get-number'), active: Boolean(route().current('get-number')), badge: '', isCenterOrb: true },
        {
            key: 'tools-group' as const,
            name: t('Tools', 'Tools'),
            shortName: t('Tools', 'Tools'),
            icon: Wrench,
            href: route('extractor'),
            active: isToolsRouteActive,
            badge: '',
            children: toolsChildren,
        },
        {
            key: 'prefix-group',
            name: t('Prefix', 'Prefix'),
            shortName: t('Prefix', 'Prefix'),
            icon: Globe,
            href: route('ranges'),
            active: isPrefixRouteActive,
            badge: '',
            children: prefixChildren,
        },
    ];

    navItems.push({ name: t('Profil', 'Profile'), shortName: t('Profil', 'Profile'), icon: UserCog, href: route('profile.edit'), active: Boolean(route().current('profile.*')), badge: '' });

    if (user?.is_admin) {
        navItems.push({ name: t('Monitoring Akses', 'Access Monitor'), shortName: t('Monitor', 'Monitor'), icon: ShieldAlert, href: route('admin.monitoring'), active: Boolean(route().current('admin.monitoring')), badge: 'SEC' });
        navItems.push({ name: t('Pengguna', 'Users'), shortName: t('User', 'Users'), icon: Users, href: route('users.index'), active: Boolean(route().current('users.*')), badge: '' });
        navItems.push({ name: t('Siaran Pesan', 'Broadcast'), shortName: t('Siaran', 'Broadcast'), icon: Megaphone, href: route('announcements.index'), active: Boolean(route().current('announcements.*')), badge: '' });
    }

    // Mobile dock: 5 symmetrical slots for all roles (Dashboard, Console, Get Number orb, Tools, Prefix)
    const mobileDockItems = navItems.slice(0, 5);
    const activeMobileBranch = mobileBranchGroup ? navItems.find((i) => i.key === mobileBranchGroup) : null;
    const activeCollapsedBranch = collapsedPopupGroup ? navItems.find((i) => i.key === collapsedPopupGroup) : null;

    if (!isMounted) return null;

    return (
        <div className="min-h-[100dvh] bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans transition-colors duration-500 overflow-x-hidden relative">
            {/* Safe-Area Top Shield (strictly covers status-bar/notch edge only, stays BELOW navbar z-[200]) */}
            <div className="fixed top-0 left-0 right-0 h-[var(--v3r-shield-h)] z-[90] bg-neutral-50/95 dark:bg-neutral-950/95 backdrop-blur-md pointer-events-none" />

            {/* Upper Floating Navbar (Dynamic Glass) */}
            <nav
                className={cn(
                    'fixed top-[var(--v3r-nav-top)] left-0 right-0 z-[200] h-14 sm:h-[60px] flex items-center justify-center px-2.5 sm:px-4 transition-all duration-500',
                    isSidebarOpen ? 'lg:left-72' : 'lg:left-20'
                )}
            >
                <LiquidGlass
                    borderRadius={100}
                    blur={4}
                    contrast={1.1}
                    brightness={1}
                    saturation={1.2}
                    shadowIntensity={0}
                    displacementScale={1}
                    elasticity={0.6}
                    className="w-full max-w-7xl h-[50px] sm:h-14 bg-white/85 dark:bg-neutral-900/85 border border-neutral-200/70 dark:border-neutral-800/70 backdrop-blur-md shadow-xl shadow-neutral-900/10"
                >
                    <div className="w-full h-full flex items-center justify-between gap-2 px-3 sm:px-6 lg:px-8">
                        <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-shrink-0">
                            {/* Sidebar Open/Close Toggle: Desktop ONLY (hidden on mobile/PWA) */}
                            <button
                                type="button"
                                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                                className="hidden lg:inline-flex p-1.5 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-all active:scale-90 flex-shrink-0"
                                title={t('Buka/Tutup Sidebar', 'Toggle Sidebar')}
                            >
                                {isSidebarOpen ? <X size={17} /> : <Menu size={17} />}
                            </button>

                            <Link href={route('dashboard')} className="lg:hidden flex items-center">
                                <ApplicationLogo />
                            </Link>
                        </div>

                        <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 flex-shrink-0">
                            <div className="hidden lg:flex items-center gap-2.5">
                                <PwaControls variant="navbar" />

                                <button
                                    type="button"
                                    onClick={toggleTheme}
                                    className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-colors flex-shrink-0"
                                    title={t('Ganti Tema', 'Toggle Theme')}
                                >
                                    {isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
                                </button>
                            </div>

                            <LanguageSwitcher compact />

                            <NotificationBellModal />

                            {/* Mobile Quick Account Button (Profile, Admin Users, Logout) */}
                            <button
                                type="button"
                                onClick={() => setShowMobileAccount((prev) => !prev)}
                                className="lg:hidden inline-flex items-center gap-1 pl-1 pr-1.5 py-0.5 sm:py-1 rounded-full bg-lime-500/15 border border-lime-500/35 text-lime-500 active:scale-95 transition-all flex-shrink-0"
                                aria-label={t('Menu Akun', 'Account Menu')}
                            >
                                <span className="w-6 h-6 rounded-full bg-lime-500/20 flex items-center justify-center overflow-hidden">
                                    {user?.avatar_url ? (
                                        <img
                                            src={user.avatar_url}
                                            alt={user.name}
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <UserIcon className="w-3.5 h-3.5" />
                                    )}
                                </span>
                                <ChevronDown size={12} className={cn('transition-transform duration-200', showMobileAccount && 'rotate-180')} />
                            </button>

                            {/* Desktop Operator Info */}
                            <div className="hidden lg:flex items-center gap-3 pl-3 sm:pl-4 border-l border-neutral-200 dark:border-neutral-800 h-6">
                                <div className="flex flex-col items-end">
                                    <span className="text-[11px] font-black text-neutral-900 dark:text-white uppercase italic tracking-tight">
                                        {user?.name}
                                    </span>
                                    <span
                                        className={cn(
                                            'text-[9px] font-black uppercase tracking-widest',
                                            user?.is_admin
                                                ? 'text-lime-500'
                                                : user?.role === 'vvip'
                                                ? 'text-amber-400'
                                                : 'text-lime-500'
                                        )}
                                    >
                                        {user?.is_admin
                                            ? t('Admin Utama', 'Root Operator')
                                            : user?.role === 'vvip'
                                            ? 'VVIP'
                                            : t('Operator', 'Operator')}
                                    </span>
                                </div>
                                <div className="w-8 h-8 rounded-full bg-lime-500/15 flex items-center justify-center border border-lime-500/30 overflow-hidden">
                                    {user?.avatar_url ? (
                                        <img
                                            src={user.avatar_url}
                                            alt={user.name}
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <UserIcon className="text-lime-500 w-4 h-4" />
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </LiquidGlass>
            </nav>

            {/* Mobile Account Popover Dropdown (replaces mobile sidebar for Profile/Users/Logout) */}
            <AnimatePresence>
                {showMobileAccount && (
                    <>
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={() => setShowMobileAccount(false)}
                            className="lg:hidden fixed inset-0 z-[190] bg-black/45 backdrop-blur-[2px]"
                        />
                        <motion.div
                            initial={{ opacity: 0, y: -10, scale: 0.96 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -10, scale: 0.96 }}
                            transition={{ duration: 0.16, ease: 'easeOut' }}
                            className="lg:hidden fixed top-[var(--v3r-popover-top)] right-3 z-[210] w-64 rounded-2xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 shadow-2xl p-3 space-y-2"
                        >
                            <div className="px-3 py-2 rounded-xl bg-neutral-100/80 dark:bg-neutral-950/80 border border-neutral-200/70 dark:border-neutral-800/80">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-black text-neutral-900 dark:text-white uppercase italic truncate">
                                        {user?.name}
                                    </span>
                                    {!user?.is_admin && user?.role === 'vvip' && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-400 text-[9px] font-black uppercase">
                                            VVIP
                                        </span>
                                    )}
                                </div>
                                <div className="text-[10px] font-mono font-bold text-lime-500 truncate">
                                    {user?.username ? `@${user.username}` : user?.email}
                                </div>
                            </div>

                            <div className="space-y-1">
                                <Link
                                    href={route('extractor')}
                                    prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                    onClick={() => setShowMobileAccount(false)}
                                    className={cn(
                                        'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors',
                                        route().current('extractor')
                                            ? 'bg-lime-500 text-neutral-950'
                                            : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                    )}
                                >
                                    <Database size={15} />
                                    {t('TG Extractor', 'TG Extractor')}
                                </Link>

                                <Link
                                    href={route('profile.edit')}
                                    prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                    onClick={() => setShowMobileAccount(false)}
                                    className={cn(
                                        'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors',
                                        route().current('profile.*')
                                            ? 'bg-lime-500 text-neutral-950'
                                            : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                    )}
                                >
                                    <UserCog size={15} />
                                    {t('Profil Akun', 'Profile Settings')}
                                </Link>

                                {user?.is_admin && (
                                    <>
                                        <Link
                                            href={route('admin.monitoring')}
                                            prefetch={['mount', 'hover']}
                                            cacheFor="15s"
                                            onClick={() => setShowMobileAccount(false)}
                                            className={cn(
                                                'flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors',
                                                route().current('admin.monitoring')
                                                    ? 'bg-lime-500 text-neutral-950'
                                                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                            )}
                                        >
                                            <span className="flex items-center gap-2.5">
                                                <ShieldAlert size={15} className={route().current('admin.monitoring') ? 'text-neutral-950' : 'text-red-400'} />
                                                {t('Monitoring Akses', 'Access Monitor')}
                                            </span>
                                            <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 font-mono text-[9px] font-black">
                                                SEC
                                            </span>
                                        </Link>

                                        <Link
                                            href={route('users.index')}
                                            prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                            onClick={() => setShowMobileAccount(false)}
                                            className={cn(
                                                'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors',
                                                route().current('users.*')
                                                    ? 'bg-lime-500 text-neutral-950'
                                                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                            )}
                                        >
                                            <Users size={15} />
                                            {t('Kelola Pengguna', 'Manage Users')}
                                        </Link>

                                        <Link
                                            href={route('announcements.index')}
                                            prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                            onClick={() => setShowMobileAccount(false)}
                                            className={cn(
                                                'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors',
                                                route().current('announcements.*')
                                                    ? 'bg-lime-500 text-neutral-950'
                                                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                            )}
                                        >
                                            <Megaphone size={15} />
                                            {t('Siaran Pesan', 'Broadcast')}
                                        </Link>
                                    </>
                                )}
                            </div>

                            <div className="pt-1.5 border-t border-neutral-200 dark:border-neutral-800 space-y-1">
                                <a
                                    href={siteLinks.community_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => setShowMobileAccount(false)}
                                    className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider text-sky-500 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 transition-colors"
                                >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                        <Send size={15} className="flex-shrink-0" />
                                        <span className="truncate">{t('Community', 'Community')}</span>
                                    </span>
                                    <span className="text-[9px] font-mono opacity-80">TG</span>
                                </a>

                                <a
                                    href={siteLinks.admin_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={() => setShowMobileAccount(false)}
                                    className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider text-lime-500 bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/25 transition-colors"
                                >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                        <Send size={15} className="flex-shrink-0" />
                                        <span className="truncate">{t('Support Admin', 'Support Admin')}</span>
                                    </span>
                                    <span className="text-[9px] font-mono opacity-85 truncate max-w-[85px]">{siteLinks.admin_handle}</span>
                                </a>
                            </div>

                            <div className="pt-1.5 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        toggleTheme();
                                        setShowMobileAccount(false);
                                    }}
                                    className="w-full py-3.5 px-4 flex items-center justify-between bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md text-xs font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-300 active:scale-[0.98] transition-all"
                                >
                                    <span>{isDarkMode ? t('Mode Terang', 'Light Mode') : t('Mode Gelap', 'Dark Mode')}</span>
                                    {isDarkMode ? <Sun size={16} className="text-amber-400" /> : <Moon size={16} className="text-lime-500" />}
                                </button>

                                <PwaControls variant="menu" onActionComplete={() => setShowMobileAccount(false)} />

                                <Link
                                    href={route('logout')}
                                    method="post"
                                    as="button"
                                    onClick={() => setShowMobileAccount(false)}
                                    className="flex items-center gap-2.5 px-3 py-2.5 w-full rounded-xl text-xs font-black uppercase tracking-wider text-red-500 hover:bg-red-500/10 transition-colors"
                                >
                                    <LogOut size={15} />
                                    {t('Keluar', 'Logout')}
                                </Link>
                            </div>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>

            <div
                className={cn(
                    'relative transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)] min-h-[100dvh] w-full min-w-0',
                    isSidebarOpen ? 'lg:pl-72' : 'lg:pl-20 px-0'
                )}
            >
                <main className="px-3 sm:px-5 lg:px-6 xl:px-7 2xl:px-10 pt-[var(--v3r-main-pt)] pb-[calc(var(--v3r-dock-bottom)+6.4rem)] lg:pb-14 w-full max-w-[1600px] min-w-0 mx-auto">
                    {header && <div className="mb-6 sm:mb-8 w-full max-w-full min-w-0">{header}</div>}
                    <div className="w-full max-w-full min-w-0">{children}</div>
                </main>
            </div>

            {/* Mobile Floating Dynamic Glass Bottom Bar */}
            <div className="lg:hidden fixed bottom-[var(--v3r-dock-bottom)] left-3 right-3 z-[900] flex items-center justify-center pointer-events-none">
                <div
                    style={{
                        WebkitBackdropFilter: 'blur(22px) saturate(160%)',
                        backdropFilter: 'blur(22px) saturate(160%)',
                    }}
                    className="pointer-events-auto w-full max-w-lg h-[76px] rounded-[34px] bg-white/80 dark:bg-neutral-900/80 border border-white/50 dark:border-neutral-700/70 shadow-2xl shadow-black/35 ring-1 ring-black/5 dark:ring-white/10"
                >
                    <div className={cn('grid w-full h-full items-center px-1.5 gap-1', mobileDockItems.length === 5 ? 'grid-cols-5' : 'grid-cols-4')}>
                        {mobileDockItems.map((item) => {
                            const Icon = item.icon;
                            const isCenterOrb = Boolean(item.isCenterOrb);

                            if (isCenterOrb) {
                                return (
                                    <div key={item.name} className="relative flex flex-col items-center justify-center">
                                        <Link
                                            href={item.href}
                                            prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                            onClick={() => setMobileBranchGroup(null)}
                                            className={cn(
                                                '-mt-6 flex flex-col items-center justify-center w-[62px] h-[62px] rounded-full transition-all duration-200 active:scale-95 ring-4 ring-white/95 dark:ring-neutral-950/95 shadow-xl',
                                                item.active
                                                    ? 'bg-gradient-to-br from-lime-400 via-lime-500 to-emerald-500 text-neutral-950 shadow-lime-500/45 font-black'
                                                    : 'bg-gradient-to-br from-neutral-900 to-neutral-800 dark:from-neutral-800 dark:to-neutral-900 text-lime-400 border border-lime-500/40 shadow-black/40 hover:border-lime-400'
                                            )}
                                        >
                                            <Icon className={cn('w-6 h-6', item.active && 'stroke-[2.5]')} />
                                            <span className="text-[8px] font-black uppercase tracking-wider leading-none mt-0.5">
                                                {item.shortName}
                                            </span>
                                        </Link>
                                    </div>
                                );
                            }

                            if (item.children) {
                                const groupKey = item.key!;
                                const isOpen = mobileBranchGroup === groupKey;
                                const isActiveOrOpen = item.active || isOpen;
                                return (
                                    <button
                                        key={groupKey}
                                        type="button"
                                        onClick={() => {
                                            setShowMobileAccount(false);
                                            setMobileBranchGroup((prev) => (prev === groupKey ? null : groupKey));
                                        }}
                                        aria-expanded={isOpen}
                                        className={cn(
                                            'relative flex flex-col items-center justify-center gap-1 h-[58px] rounded-[24px] transition-all duration-200 active:scale-95',
                                            isActiveOrOpen
                                                ? 'bg-lime-500 text-neutral-950 shadow-lg shadow-lime-500/30 font-black'
                                                : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                                        )}
                                    >
                                        <span className="relative inline-flex items-center justify-center">
                                            <Icon className={cn('w-5 h-5', isActiveOrOpen && 'stroke-[2.4]')} />
                                            <ChevronUp
                                                size={10}
                                                className={cn(
                                                    'absolute -top-1 -right-2.5 transition-transform duration-200',
                                                    isOpen && 'rotate-180'
                                                )}
                                            />
                                        </span>
                                        <span className="text-[9.5px] font-black uppercase tracking-wider truncate max-w-[58px] leading-none">
                                            {item.shortName}
                                        </span>
                                    </button>
                                );
                            }
                            return (
                                <Link
                                    key={item.name}
                                    href={item.href}
                                    prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                    onClick={() => setMobileBranchGroup(null)}
                                    className={cn(
                                        'relative flex flex-col items-center justify-center gap-1 h-[58px] rounded-[24px] transition-all duration-200 active:scale-95',
                                        item.active
                                            ? 'bg-lime-500 text-neutral-950 shadow-lg shadow-lime-500/30 font-black'
                                            : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                                    )}
                                >
                                    <Icon className={cn('w-5 h-5', item.active && 'stroke-[2.4]')} />
                                    <span className="text-[9.5px] font-black uppercase tracking-wider truncate max-w-[58px] leading-none">
                                        {item.shortName}
                                    </span>
                                </Link>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Desktop Sidebar Only (hidden cleanly on mobile screens < lg) */}
            <aside
                className={cn(
                    'hidden lg:block fixed left-0 top-0 z-[1000] h-[100dvh] pt-safe pb-safe transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)] border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shadow-2xl shadow-black/25',
                    isSidebarOpen ? 'w-72' : 'w-20'
                )}
            >
                <div className="flex flex-col h-full px-3 py-4">
                    {/* Brand Header */}
                    <div className="flex items-center justify-between gap-3 mb-6 px-2 h-14 overflow-hidden flex-shrink-0">
                        <Link href={route('dashboard')} className="flex items-center gap-2.5 group">
                            <ApplicationLogo showText={false} />
                            <AnimatePresence mode="wait">
                                {isSidebarOpen && (
                                    <motion.div
                                        initial={{ opacity: 0, x: -8 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, x: -8 }}
                                        className="flex flex-col leading-none"
                                    >
                                        <span className="text-xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase italic">
                                            V3R<span className="text-lime-500">NET</span>
                                        </span>
                                        <span className="text-[9px] font-black tracking-[0.25em] text-neutral-400 dark:text-neutral-500 uppercase mt-1">
                                            GLOBAL OTP CORE
                                        </span>
                                    </motion.div>
                                )}
                            </AnimatePresence>
                        </Link>
                    </div>

                    <nav className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                        {navItems.map((item) => {
                            if (item.children) {
                                const groupKey = item.key!;
                                const isDesktopOpen = openDesktopGroup === groupKey;
                                const isCollapsedOpen = collapsedPopupGroup === groupKey;
                                const highlightParent = item.active && !isDesktopOpen;
                                return (
                                    <div key={groupKey} className="space-y-1">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (isSidebarOpen) {
                                                    setOpenDesktopGroup((prev) => (prev === groupKey ? null : groupKey));
                                                } else {
                                                    setCollapsedPopupGroup((prev) => (prev === groupKey ? null : groupKey));
                                                }
                                            }}
                                            aria-expanded={isSidebarOpen ? isDesktopOpen : isCollapsedOpen}
                                            className={cn(
                                                'relative w-full flex items-center justify-between px-3.5 py-3.5 rounded-md transition-all duration-200 group',
                                                highlightParent
                                                    ? 'bg-lime-500 text-neutral-950 shadow-lg shadow-lime-500/25 font-black'
                                                    : item.active
                                                    ? 'bg-lime-500/12 text-lime-500 border border-lime-500/35 font-black'
                                                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-lime-500'
                                            )}
                                        >
                                            <div className="flex items-center gap-3.5 min-w-0">
                                                <item.icon className="w-5 h-5 flex-shrink-0" />
                                                <AnimatePresence>
                                                    {isSidebarOpen && (
                                                        <motion.span
                                                            initial={{ opacity: 0, x: -4 }}
                                                            animate={{ opacity: 1, x: 0 }}
                                                            exit={{ opacity: 0, x: -4 }}
                                                            className="text-xs font-black uppercase tracking-wider truncate"
                                                        >
                                                            {item.name}
                                                        </motion.span>
                                                    )}
                                                </AnimatePresence>
                                            </div>
                                            {isSidebarOpen && (
                                                <ChevronDown
                                                    size={15}
                                                    className={cn(
                                                        'flex-shrink-0 transition-transform duration-200',
                                                        isDesktopOpen && 'rotate-180'
                                                    )}
                                                />
                                            )}
                                        </button>

                                        <AnimatePresence initial={false}>
                                            {isSidebarOpen && isDesktopOpen && (
                                                <motion.div
                                                    initial={{ opacity: 0, height: 0 }}
                                                    animate={{ opacity: 1, height: 'auto' }}
                                                    exit={{ opacity: 0, height: 0 }}
                                                    transition={{ duration: 0.16, ease: 'easeOut' }}
                                                    className="overflow-hidden ml-5 pl-3 border-l-2 border-neutral-200 dark:border-neutral-800 space-y-1 mt-1"
                                                >
                                                    {item.children.map((sub) => {
                                                        const SubIcon = sub.icon;
                                                        return (
                                                            <Link
                                                                key={sub.name}
                                                                href={sub.href}
                                                                prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                                                className={cn(
                                                                    'flex items-center justify-between px-3 py-2.5 rounded-md transition-all duration-200',
                                                                    sub.active
                                                                        ? 'bg-lime-500 text-neutral-950 shadow-md shadow-lime-500/20 font-black'
                                                                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-lime-500'
                                                                )}
                                                            >
                                                                <div className="flex items-center gap-2.5 min-w-0">
                                                                    <SubIcon className="w-4 h-4 flex-shrink-0" />
                                                                    <span className="text-[11px] font-black uppercase tracking-wider truncate">
                                                                        {sub.name}
                                                                    </span>
                                                                </div>
                                                                {sub.badge && (
                                                                    <span
                                                                        className={cn(
                                                                            'px-1.5 py-0.5 rounded-full text-[9px] font-black tracking-widest uppercase flex-shrink-0',
                                                                            sub.active
                                                                                ? 'bg-neutral-950 text-lime-400'
                                                                                : 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                                        )}
                                                                    >
                                                                        {sub.badge}
                                                                    </span>
                                                                )}
                                                            </Link>
                                                        );
                                                    })}
                                                </motion.div>
                                            )}
                                        </AnimatePresence>
                                    </div>
                                );
                            }

                            return (
                                <Link
                                    key={item.name}
                                    href={item.href}
                                    prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                    className={cn(
                                        'relative flex items-center justify-between px-3.5 py-3.5 rounded-md transition-all duration-200 group',
                                        item.active
                                            ? 'bg-lime-500 text-neutral-950 shadow-lg shadow-lime-500/25 font-black'
                                            : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-lime-500'
                                    )}
                                >
                                    <div className="flex items-center gap-3.5 min-w-0">
                                        <item.icon className="w-5 h-5 flex-shrink-0" />
                                        <AnimatePresence>
                                            {isSidebarOpen && (
                                                <motion.span
                                                    initial={{ opacity: 0, x: -4 }}
                                                    animate={{ opacity: 1, x: 0 }}
                                                    exit={{ opacity: 0, x: -4 }}
                                                    className="text-xs font-black uppercase tracking-wider truncate"
                                                >
                                                    {item.name}
                                                </motion.span>
                                            )}
                                        </AnimatePresence>
                                    </div>
                                    {isSidebarOpen && item.badge && (
                                        <span
                                            className={cn(
                                                'px-2 py-0.5 rounded-full text-[9px] font-black tracking-widest uppercase',
                                                item.active
                                                    ? 'bg-neutral-950 text-lime-400'
                                                    : item.badge === 'LIVE'
                                                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                                    : item.badge === '30S'
                                                    ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400'
                                            )}
                                        >
                                            {item.badge}
                                        </span>
                                    )}
                                </Link>
                            );
                        })}
                    </nav>

                    <div className="pt-3 border-t border-neutral-200 dark:border-neutral-900 space-y-1.5 flex-shrink-0">
                        <a
                            href={siteLinks.community_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={t('Community Group (Telegram)', 'Community Group (Telegram)')}
                            className="flex items-center gap-3.5 px-3.5 py-2.5 w-full rounded-md text-sky-500 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 transition-all"
                        >
                            <Send className="w-4 h-4 flex-shrink-0" />
                            {isSidebarOpen && (
                                <span className="font-black text-[11px] uppercase tracking-wider truncate">
                                    {t('Community', 'Community')}
                                </span>
                            )}
                        </a>

                        <a
                            href={siteLinks.admin_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={t(`Support Admin (${siteLinks.admin_handle})`, `Support Admin (${siteLinks.admin_handle})`)}
                            className="flex items-center justify-between gap-2 px-3.5 py-2.5 w-full rounded-md text-lime-500 bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/25 transition-all"
                        >
                            <span className="flex items-center gap-3.5 min-w-0">
                                <Send className="w-4 h-4 flex-shrink-0" />
                                {isSidebarOpen && (
                                    <span className="font-black text-[11px] uppercase tracking-wider truncate">
                                        {t('Support Admin', 'Support Admin')}
                                    </span>
                                )}
                            </span>
                            {isSidebarOpen && (
                                <span className="text-[9px] font-mono font-bold opacity-85 truncate max-w-[78px]">
                                    {siteLinks.admin_handle}
                                </span>
                            )}
                        </a>

                        <Link
                            href={route('logout')}
                            method="post"
                            as="button"
                            className="flex items-center gap-3.5 px-3.5 py-3.5 w-full rounded-md text-neutral-500 hover:bg-red-500/10 hover:text-red-500 transition-all"
                        >
                            <LogOut className="w-5 h-5 flex-shrink-0" />
                            {isSidebarOpen && <span className="font-black text-xs uppercase tracking-widest">{t('KELUAR', 'LOGOUT')}</span>}
                        </Link>
                    </div>
                </div>
            </aside>

            {/* Mobile Bottom Bar External Branch Popup ("Tools" / "Prefix") */}
            {typeof document !== 'undefined' &&
                createPortal(
                    <AnimatePresence>
                        {activeMobileBranch?.children && (
                            <>
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.14 }}
                                    onClick={() => setMobileBranchGroup(null)}
                                    className="lg:hidden fixed inset-0 z-[940] bg-black/40 backdrop-blur-[2px]"
                                />
                                <div className="lg:hidden fixed bottom-[calc(var(--v3r-dock-bottom)+5.35rem)] left-3 right-3 z-[950] flex justify-center pointer-events-none">
                                    <motion.div
                                        initial={{ opacity: 0, y: 14, scale: 0.96 }}
                                        animate={{ opacity: 1, y: 0, scale: 1 }}
                                        exit={{ opacity: 0, y: 10, scale: 0.96 }}
                                        transition={{ duration: 0.16, ease: 'easeOut' }}
                                        style={{
                                            WebkitBackdropFilter: 'blur(24px) saturate(170%)',
                                            backdropFilter: 'blur(24px) saturate(170%)',
                                        }}
                                        className="pointer-events-auto w-full max-w-sm rounded-[26px] bg-white/88 dark:bg-neutral-900/88 border border-white/50 dark:border-neutral-700/75 shadow-2xl shadow-black/45 p-3 space-y-2"
                                    >
                                        <div className="flex items-center justify-between px-2 pt-0.5 pb-1 border-b border-neutral-200/70 dark:border-neutral-800/80">
                                            <span className="text-[10px] font-black uppercase tracking-[0.22em] text-lime-500">
                                                {t(`MENU CABANG • ${activeMobileBranch.name.toUpperCase()}`, `${activeMobileBranch.name.toUpperCase()} BRANCH MENU`)}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setMobileBranchGroup(null)}
                                                aria-label={t('Tutup', 'Close')}
                                                className="p-1 rounded-full text-neutral-400 hover:text-neutral-900 dark:hover:text-white transition-colors"
                                            >
                                                <X size={14} />
                                            </button>
                                        </div>

                                        <div className="space-y-1.5">
                                            {activeMobileBranch.children.map((sub) => {
                                                const SubIcon = sub.icon;
                                                return (
                                                    <Link
                                                        key={sub.name}
                                                        href={sub.href}
                                                        prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                                        onClick={() => setMobileBranchGroup(null)}
                                                        className={cn(
                                                            'flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl transition-all active:scale-[0.98]',
                                                            sub.active
                                                                ? 'bg-lime-500 text-neutral-950 shadow-md shadow-lime-500/25 font-black'
                                                                : 'bg-neutral-100/80 dark:bg-neutral-950/75 text-neutral-800 dark:text-neutral-100 hover:border-lime-500/40 border border-neutral-200/60 dark:border-neutral-800'
                                                        )}
                                                    >
                                                        <div className="flex items-center gap-3 min-w-0">
                                                            <div
                                                                className={cn(
                                                                    'w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0',
                                                                    sub.active
                                                                        ? 'bg-neutral-950/15 text-neutral-950'
                                                                        : 'bg-lime-500/12 text-lime-500'
                                                                )}
                                                            >
                                                                <SubIcon size={18} />
                                                            </div>
                                                            <div className="min-w-0">
                                                                <p className="text-xs font-black uppercase tracking-wider truncate">
                                                                    {sub.name}
                                                                </p>
                                                                <p
                                                                    className={cn(
                                                                        'text-[10px] font-semibold truncate',
                                                                        sub.active ? 'text-neutral-900/75' : 'text-neutral-500 dark:text-neutral-400'
                                                                    )}
                                                                >
                                                                    {sub.desc}
                                                                </p>
                                                            </div>
                                                        </div>

                                                        {sub.badge && (
                                                            <span
                                                                className={cn(
                                                                    'px-2 py-0.5 rounded-full text-[9px] font-black tracking-widest uppercase flex-shrink-0',
                                                                    sub.active
                                                                        ? 'bg-neutral-950 text-lime-400'
                                                                        : 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                                )}
                                                            >
                                                                {sub.badge}
                                                            </span>
                                                        )}
                                                    </Link>
                                                );
                                            })}
                                        </div>
                                    </motion.div>
                                </div>
                            </>
                        )}
                    </AnimatePresence>,
                    document.body
                )}

            {/* Desktop Collapsed Sidebar External Branch Popup */}
            {typeof document !== 'undefined' &&
                createPortal(
                    <AnimatePresence>
                        {!isSidebarOpen && activeCollapsedBranch?.children && (
                            <>
                                <div
                                    onClick={() => setCollapsedPopupGroup(null)}
                                    className="hidden lg:block fixed inset-0 z-[1090]"
                                />
                                <motion.div
                                    initial={{ opacity: 0, x: -8, scale: 0.96 }}
                                    animate={{ opacity: 1, x: 0, scale: 1 }}
                                    exit={{ opacity: 0, x: -8, scale: 0.96 }}
                                    transition={{ duration: 0.14, ease: 'easeOut' }}
                                    className="hidden lg:block fixed left-[5.5rem] top-56 z-[1100] w-60 rounded-2xl bg-white/92 dark:bg-neutral-900/92 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 shadow-2xl p-2.5 space-y-1.5"
                                >
                                    <div className="px-2 py-1 border-b border-neutral-200/70 dark:border-neutral-800 text-[10px] font-black uppercase tracking-[0.2em] text-lime-500">
                                        {t(`Menu Cabang • ${activeCollapsedBranch.name}`, `${activeCollapsedBranch.name} Branch`)}
                                    </div>
                                    {activeCollapsedBranch.children.map((sub) => {
                                        const SubIcon = sub.icon;
                                        return (
                                            <Link
                                                key={sub.name}
                                                href={sub.href}
                                                prefetch={['mount', 'hover']}
                                    cacheFor="30s"
                                                onClick={() => setCollapsedPopupGroup(null)}
                                                className={cn(
                                                    'flex items-center justify-between px-3 py-2.5 rounded-xl transition-all',
                                                    sub.active
                                                        ? 'bg-lime-500 text-neutral-950 font-black shadow-md shadow-lime-500/20'
                                                        : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                                )}
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <SubIcon size={15} className="flex-shrink-0" />
                                                    <span className="text-xs font-black uppercase tracking-wider truncate">
                                                        {sub.name}
                                                    </span>
                                                </div>
                                                {sub.badge && (
                                                    <span
                                                        className={cn(
                                                            'px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase',
                                                            sub.active
                                                                ? 'bg-neutral-950 text-lime-400'
                                                                : 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                        )}
                                                    >
                                                        {sub.badge}
                                                    </span>
                                                )}
                                            </Link>
                                        );
                                    })}
                                </motion.div>
                            </>
                        )}
                    </AnimatePresence>,
                    document.body
                )}

            {typeof document !== 'undefined' &&
                bannedNotice &&
                createPortal(
                    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/85 backdrop-blur-md p-4">
                        <div className="w-full max-w-md rounded-2xl bg-neutral-950 border border-red-500/60 p-6 shadow-2xl shadow-red-600/30 space-y-4 text-center">
                            <div className="mx-auto w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-500">
                                <ShieldAlert size={28} />
                            </div>
                            <div className="space-y-1">
                                <h2 className="text-lg font-black uppercase tracking-wider text-red-500">
                                    {t('AKUN ANDA DIBANNED', 'ACCOUNT BANNED')}
                                </h2>
                                <p className="text-xs text-neutral-400">
                                    {t(
                                        'Sesi Anda dihentikan karena akun telah dibanned oleh Administrator.',
                                        'Your session has been terminated because your account was banned by an Administrator.'
                                    )}
                                </p>
                            </div>
                            <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-left space-y-1">
                                <div className="text-[10px] font-black uppercase tracking-widest text-red-400">
                                    {t('Alasan Banned:', 'Ban Reason:')}
                                </div>
                                <div className="text-xs font-bold text-white break-words">
                                    {bannedNotice.reason}
                                </div>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2 pt-1">
                                <a
                                    href="https://t.me/V3rGGG"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 py-2.5 px-4 rounded-xl bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all"
                                >
                                    {t('Hubungi Admin @V3rGGG', 'Contact Admin @V3rGGG')}
                                </a>
                                <button
                                    type="button"
                                    onClick={() => {
                                        window.location.href = route('login');
                                    }}
                                    className="flex-1 py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase tracking-wider transition-all"
                                >
                                    {t('Ke Halaman Login', 'Go to Login')}
                                </button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </div>
    );
}
