import { useState, useEffect, PropsWithChildren, ReactNode } from 'react';
import { Link, usePage } from '@inertiajs/react';
import {
    LayoutDashboard,
    Smartphone,
    Terminal,
    Globe,
    Radar,
    Users,
    LogOut,
    User as UserIcon,
    UserCog,
    Menu,
    X,
    Sun,
    Moon,
    ChevronDown,
    Megaphone,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import ApplicationLogo from '@/Components/ApplicationLogo';
import PwaControls from '@/Components/PwaControls';
import NotificationBellModal from '@/Components/NotificationBellModal';
import { LiquidGlass } from '@liquidglass/react';
import { useLang } from '@/lib/i18n';
import { syncThemeColorMeta } from '@/lib/pwa';

function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export default function Authenticated({ children, header }: PropsWithChildren<{ header?: ReactNode }>) {
    const user = usePage().props.auth.user as any;
    const { lang, toggleLang, t } = useLang();
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [isMounted, setIsMounted] = useState(false);
    const [showMobileAccount, setShowMobileAccount] = useState(false);

    useEffect(() => {
        setIsMounted(true);
        const savedTheme = localStorage.getItem('theme');
        const dark = savedTheme !== 'light';
        setIsDarkMode(dark);
        syncThemeColorMeta(dark);

        const handleResize = () => {
            if (window.innerWidth < 1024) {
                setIsSidebarOpen(false);
            } else {
                setIsSidebarOpen(true);
                setShowMobileAccount(false);
            }
        };

        handleResize();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const toggleTheme = () => {
        const newTheme = !isDarkMode;
        setIsDarkMode(newTheme);
        localStorage.setItem('theme', newTheme ? 'dark' : 'light');
        syncThemeColorMeta(newTheme);
    };

    const navItems = [
        { name: t('Beranda', 'Dashboard'), shortName: t('Beranda', 'Home'), icon: LayoutDashboard, href: route('dashboard'), active: route().current('dashboard'), badge: '' },
        { name: t('Ambil Nomor', 'Get Number'), shortName: t('Nomor', 'Get #'), icon: Smartphone, href: route('get-number'), active: route().current('get-number'), badge: '' },
        { name: t('Konsol Live', 'Console'), shortName: t('Konsol', 'Live'), icon: Terminal, href: route('console'), active: route().current('console'), badge: 'LIVE' },
        { name: t('List Prefix', 'List Prefix'), shortName: t('Prefix', 'Prefix'), icon: Globe, href: route('ranges'), active: route().current('ranges'), badge: '' },
    ];

    if (user?.is_admin || user?.role === 'vvip') {
        navItems.push({ name: t('Tracker Prefix', 'Prefix Tracker'), shortName: t('Tracker', 'Tracker'), icon: Radar, href: route('prefix-tracker'), active: route().current('prefix-tracker'), badge: '30S' });
    }

    navItems.push({ name: t('Profil', 'Profile'), shortName: t('Profil', 'Profile'), icon: UserCog, href: route('profile.edit'), active: route().current('profile.*'), badge: '' });

    if (user?.is_admin) {
        navItems.push({ name: t('Pengguna', 'Users'), shortName: t('User', 'Users'), icon: Users, href: route('users.index'), active: route().current('users.*'), badge: '' });
        navItems.push({ name: t('Siaran Pesan', 'Broadcast'), shortName: t('Siaran', 'Broadcast'), icon: Megaphone, href: route('announcements.index'), active: route().current('announcements.*'), badge: '' });
    }

    const mobileDockItems = navItems.slice(0, 5);

    if (!isMounted) return null;

    return (
        <div className="min-h-[100dvh] bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans transition-colors duration-500 overflow-x-hidden relative">
            {/* Safe-Area Top Shield (strictly covers status-bar/notch edge only, stays BELOW navbar z-[200]) */}
            <div className="fixed top-0 left-0 right-0 h-[calc(env(safe-area-inset-top,0px)+1rem)] z-[90] bg-neutral-50/95 dark:bg-neutral-950/95 backdrop-blur-md pointer-events-none" />

            {/* Upper Floating Navbar (Dynamic Glass) */}
            <nav
                className={cn(
                    'fixed top-[calc(env(safe-area-inset-top,0px)+1.15rem)] left-0 right-0 z-[200] h-12 flex items-center justify-center px-3 sm:px-4 transition-all duration-500',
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
                    className="w-full max-w-7xl h-11 bg-white/85 dark:bg-neutral-900/85 border border-neutral-200/70 dark:border-neutral-800/70 backdrop-blur-md shadow-xl shadow-neutral-900/10"
                >
                    <div className="w-full h-full flex items-center justify-between px-3.5 sm:px-6 lg:px-8">
                        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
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
                                <ApplicationLogo className="scale-90 origin-left" />
                            </Link>
                        </div>

                        <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3">
                            <PwaControls variant="navbar" />

                            <button
                                type="button"
                                onClick={toggleLang}
                                className="px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:border-lime-500/60 hover:text-lime-500 transition-colors"
                                title={t('Ganti Bahasa ke English', 'Switch Language to Indonesian')}
                            >
                                {lang === 'id' ? 'ID' : 'EN'}
                            </button>

                            <button
                                type="button"
                                onClick={toggleTheme}
                                className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-colors"
                                title={t('Ganti Tema', 'Toggle Theme')}
                            >
                                {isDarkMode ? <Sun size={17} /> : <Moon size={17} />}
                            </button>

                            <NotificationBellModal />

                            {/* Mobile Quick Account Button (Profile, Admin Users, Logout) */}
                            <button
                                type="button"
                                onClick={() => setShowMobileAccount((prev) => !prev)}
                                className="lg:hidden inline-flex items-center gap-1 pl-1 pr-1.5 py-1 rounded-full bg-lime-500/15 border border-lime-500/35 text-lime-500 active:scale-95 transition-all"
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
                            className="lg:hidden fixed top-[calc(env(safe-area-inset-top,0px)+4.6rem)] right-3 z-[210] w-64 rounded-2xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 shadow-2xl p-3 space-y-2"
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
                                    href={route('profile.edit')}
                                    prefetch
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
                                            href={route('users.index')}
                                            prefetch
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
                                            prefetch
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

                            <div className="pt-1.5 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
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
                    'relative transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)] min-h-[100dvh]',
                    isSidebarOpen ? 'lg:pl-72' : 'lg:pl-20 px-0'
                )}
            >
                <main className="px-3.5 sm:px-5 lg:px-10 pt-[calc(env(safe-area-inset-top,0px)+5.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+7.5rem)] lg:pb-14 max-w-[1600px] mx-auto">
                    {header && <div className="mb-6 sm:mb-8">{header}</div>}
                    <div>{children}</div>
                </main>
            </div>

            {/* Mobile Floating Dynamic Glass Bottom Bar */}
            <div className="lg:hidden fixed bottom-[calc(env(safe-area-inset-bottom,0px)+0.85rem)] left-3 right-3 z-[900] flex items-center justify-center pointer-events-none">
                <div
                    style={{
                        WebkitBackdropFilter: 'blur(22px) saturate(160%)',
                        backdropFilter: 'blur(22px) saturate(160%)',
                    }}
                    className="pointer-events-auto w-full max-w-lg h-[76px] rounded-[34px] bg-white/80 dark:bg-neutral-900/80 border border-white/50 dark:border-neutral-700/70 shadow-2xl shadow-black/35 ring-1 ring-black/5 dark:ring-white/10"
                >
                    <div className="grid grid-cols-5 w-full h-full items-center px-2 gap-1.5">
                        {mobileDockItems.map((item) => {
                            const Icon = item.icon;
                            return (
                                <Link
                                    key={item.name}
                                    href={item.href}
                                    prefetch
                                    className={cn(
                                        'relative flex flex-col items-center justify-center gap-1 h-[60px] rounded-[26px] transition-all duration-200 active:scale-95',
                                        item.active
                                            ? 'bg-lime-500 text-neutral-950 shadow-lg shadow-lime-500/30 font-black'
                                            : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                                    )}
                                >
                                    <Icon className={cn('w-5 h-5', item.active && 'stroke-[2.4]')} />
                                    <span className="text-[10px] font-black uppercase tracking-wider truncate max-w-[64px] leading-none">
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
                        {navItems.map((item) => (
                            <Link
                                key={item.name}
                                href={item.href}
                                prefetch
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
                        ))}
                    </nav>

                    <div className="pt-3 border-t border-neutral-200 dark:border-neutral-900 space-y-2 flex-shrink-0">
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
        </div>
    );
}
