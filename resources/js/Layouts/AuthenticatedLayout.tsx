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
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import ApplicationLogo from '@/Components/ApplicationLogo';
import { LiquidGlass } from '@liquidglass/react';
import { useLang } from '@/lib/i18n';

function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export default function Authenticated({ children, header }: PropsWithChildren<{ header?: ReactNode }>) {
    const user = usePage().props.auth.user as any;
    const { lang, toggleLang, t } = useLang();
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [isMounted, setIsMounted] = useState(false);

    useEffect(() => {
        setIsMounted(true);
        const savedTheme = localStorage.getItem('theme');
        if (savedTheme === 'light') {
            setIsDarkMode(false);
            document.documentElement.classList.remove('dark');
        } else {
            setIsDarkMode(true);
            document.documentElement.classList.add('dark');
        }

        const handleResize = () => {
            if (window.innerWidth < 1024) {
                setIsSidebarOpen(false);
            } else {
                setIsSidebarOpen(true);
            }
        };

        handleResize();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const toggleTheme = () => {
        const newTheme = !isDarkMode;
        setIsDarkMode(newTheme);
        if (newTheme) {
            document.documentElement.classList.add('dark');
            localStorage.setItem('theme', 'dark');
        } else {
            document.documentElement.classList.remove('dark');
            localStorage.setItem('theme', 'light');
        }
    };

    const navItems = [
        { name: t('Beranda', 'Dashboard'), icon: LayoutDashboard, href: route('dashboard'), active: route().current('dashboard'), badge: '' },
        { name: t('Ambil Nomor', 'Get Number'), icon: Smartphone, href: route('get-number'), active: route().current('get-number'), badge: '' },
        { name: t('Konsol Live', 'Console'), icon: Terminal, href: route('console'), active: route().current('console'), badge: 'LIVE' },
        { name: t('List Prefix', 'List Prefix'), icon: Globe, href: route('ranges'), active: route().current('ranges'), badge: '' },
        { name: t('Tracker Prefix', 'Prefix Tracker'), icon: Radar, href: route('prefix-tracker'), active: route().current('prefix-tracker'), badge: '30S' },
        { name: t('Profil', 'Profile'), icon: UserCog, href: route('profile.edit'), active: route().current('profile.*'), badge: '' },
    ];

    if (user?.is_admin) {
        navItems.push({ name: t('Pengguna', 'Users'), icon: Users, href: route('users.index'), active: route().current('users.*'), badge: '' });
    }

    if (!isMounted) return null;

    return (
        <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans transition-colors duration-500 overflow-x-hidden relative">
            <div className={cn(
                'relative z-0 transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)] min-h-screen',
                isSidebarOpen ? 'lg:pl-72' : 'lg:pl-20 px-0'
            )}>
                {/* Upper Floating Navbar */}
                <nav
                    className="fixed top-3 left-0 lg:left-20 right-0 z-[100] h-12 flex items-center justify-center px-4 transition-all duration-500"
                    style={{ left: isSidebarOpen && window.innerWidth >= 1024 ? '18rem' : undefined }}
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
                        className="w-full max-w-7xl h-11 bg-white/80 dark:bg-neutral-900/80 border border-neutral-200/60 dark:border-neutral-800/60 backdrop-blur-md shadow-xl shadow-neutral-900/5"
                    >
                        <div className="w-full h-full flex items-center justify-between px-5 lg:px-8">
                            <div className="flex items-center gap-4">
                                <button
                                    onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                                    className="p-1.5 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-all active:scale-90"
                                    title="Toggle Navigation"
                                >
                                    {isSidebarOpen ? <X size={18} /> : <Menu size={18} />}
                                </button>
                            </div>

                            <div className="flex items-center gap-2 lg:gap-4">
                                <button
                                    onClick={toggleLang}
                                    className="px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:border-lime-500/60 hover:text-lime-500 transition-colors"
                                    title={t('Ganti Bahasa ke English', 'Switch Language to Indonesian')}
                                >
                                    {lang === 'id' ? 'ID' : 'EN'}
                                </button>

                                <button
                                    onClick={toggleTheme}
                                    className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-colors"
                                    title={t('Ganti Tema', 'Toggle Theme')}
                                >
                                    {isDarkMode ? <Sun size={18} /> : <Moon size={18} />}
                                </button>

                                <div className="hidden sm:flex items-center gap-3 pl-4 border-l border-neutral-200 dark:border-neutral-800 h-6">
                                    <div className="flex flex-col items-end">
                                        <span className="text-[11px] font-black text-neutral-900 dark:text-white uppercase italic tracking-tight">
                                            {user?.name}
                                        </span>
                                        <span className="text-[9px] font-bold text-lime-500 uppercase tracking-widest">
                                            {user?.is_admin ? t('Admin Utama', 'Root Operator') : t('Operator', 'Operator')}
                                        </span>
                                    </div>
                                    <div className="w-7 h-7 rounded-full bg-lime-500/15 flex items-center justify-center border border-lime-500/30">
                                        <UserIcon className="text-lime-500 w-3.5 h-3.5" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </LiquidGlass>
                </nav>

                <main className="px-5 lg:px-10 pt-20 pb-14 max-w-[1600px] mx-auto">
                    {header && <div className="mb-8">{header}</div>}
                    <motion.div
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.45 }}
                    >
                        {children}
                    </motion.div>
                </main>
            </div>

            {/* Mobile Backdrop */}
            <AnimatePresence>
                {isSidebarOpen && window.innerWidth < 1024 && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setIsSidebarOpen(false)}
                        className="fixed inset-0 bg-neutral-950/80 backdrop-blur-md z-[998] lg:hidden"
                    />
                )}
            </AnimatePresence>

            {/* Sidebar */}
            <aside
                className={cn(
                    'fixed left-0 top-0 z-[1000] h-screen transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)] border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 shadow-2xl shadow-black/25',
                    isSidebarOpen ? 'w-72 translate-x-0' : 'w-20 -translate-x-full lg:translate-x-0'
                )}
            >
                <div className="flex flex-col h-full px-3 py-4">
                    {/* Brand Header */}
                    <div className="flex items-center gap-3 mb-7 px-2 h-14 overflow-hidden">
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
                                onClick={() => window.innerWidth < 1024 && setIsSidebarOpen(false)}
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

                    <div className="pt-4 border-t border-neutral-200 dark:border-neutral-900">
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
