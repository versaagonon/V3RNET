import { Link } from '@inertiajs/react';
import { Sun, Moon, Menu, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import ApplicationLogo from '@/Components/ApplicationLogo';
import PwaControls from '@/Components/PwaControls';
import { LiquidGlass } from '@liquidglass/react';
import { useLang } from '@/lib/i18n';
import { syncThemeColorMeta } from '@/lib/pwa';

export default function Navbar({ auth }: { auth?: any }) {
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const { lang, toggleLang, t } = useLang();

    useEffect(() => {
        const savedTheme = localStorage.getItem('theme');
        const dark = savedTheme !== 'light';
        setIsDarkMode(dark);
        syncThemeColorMeta(dark);
    }, []);

    const toggleTheme = () => {
        const newTheme = !isDarkMode;
        setIsDarkMode(newTheme);
        localStorage.setItem('theme', newTheme ? 'dark' : 'light');
        syncThemeColorMeta(newTheme);
    };

    return (
        <nav className="fixed top-[calc(env(safe-area-inset-top,0px)+1.15rem)] w-full z-[200] h-12 flex items-center justify-center px-3 sm:px-8">
            <LiquidGlass
                borderRadius={100}
                blur={4}
                contrast={1.1}
                brightness={1}
                saturation={1.2}
                shadowIntensity={0}
                displacementScale={1}
                elasticity={0.6}
                className="w-full max-w-7xl h-11 bg-white/85 dark:bg-neutral-900/85 border border-neutral-200/60 dark:border-neutral-800/60 backdrop-blur-md relative z-[201]"
            >
                <div className="w-full h-full flex items-center justify-between px-4 sm:px-10">
                    <Link href="/" className="flex items-center gap-2 sm:gap-3">
                        <ApplicationLogo className="flex items-center" />
                    </Link>

                    <div className="flex items-center gap-2 sm:gap-4 lg:gap-5">
                        <div className="hidden lg:flex items-center gap-8 text-xs font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                            <Link href="/#about" className="hover:text-lime-600 transition-colors">{t('Beranda', 'Home')}</Link>
                            <Link href="/#features" className="hover:text-lime-600 transition-colors">{t('Fitur', 'Features')}</Link>
                            <Link href="/#service" className="hover:text-lime-600 transition-colors">{t('Layanan', 'Services')}</Link>
                        </div>

                        <div className="hidden sm:flex items-center gap-1.5">
                            <PwaControls variant="navbar" />
                        </div>

                        <button
                            type="button"
                            onClick={toggleLang}
                            className="px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[10px] font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:border-lime-500/60 hover:text-lime-500 transition-colors"
                            title={t('Ganti ke English', 'Switch to Indonesian')}
                        >
                            {lang === 'id' ? 'ID' : 'EN'}
                        </button>

                        <button
                            type="button"
                            onClick={toggleTheme}
                            className="p-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-lime-600 transition-colors"
                            title={t('Ganti Tema', 'Toggle Theme')}
                        >
                            {isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
                        </button>

                        {auth?.user ? (
                            <Link
                                href={route('dashboard')}
                                className="hidden lg:block px-6 py-1.5 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-full text-[10px] sm:text-xs font-black tracking-widest hover:scale-105 active:scale-95 transition-all text-center"
                            >
                                {t('DASHBOR', 'DASHBOARD')}
                            </Link>
                        ) : (
                            <Link
                                href={route('login')}
                                className="hidden lg:block px-8 py-1.5 bg-lime-500 text-neutral-950 rounded-full text-[10px] sm:text-xs font-black tracking-widest hover:bg-lime-400 hover:scale-105 active:scale-95 transition-all"
                            >
                                {t('MASUK', 'LOGIN')}
                            </Link>
                        )}

                        <button
                            type="button"
                            onClick={() => setIsMenuOpen(!isMenuOpen)}
                            className="lg:hidden p-1.5 text-neutral-600 dark:text-neutral-300 hover:text-lime-500 transition-colors"
                            aria-label="Toggle Menu"
                        >
                            {isMenuOpen ? <X size={20} /> : <Menu size={20} />}
                        </button>
                    </div>
                </div>
            </LiquidGlass>

            <AnimatePresence>
                {isMenuOpen && (
                    <motion.div
                        initial={{ opacity: 0, scale: 0.98, y: -5 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.98, y: -5 }}
                        transition={{ duration: 0.15, ease: 'easeOut' }}
                        className="absolute top-[3.5rem] left-3 right-3 z-[210] lg:hidden rounded-xl bg-white/95 dark:bg-neutral-950/95 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 p-5 flex flex-col gap-5 shadow-2xl"
                    >
                        <div className="flex flex-col gap-4 px-2 pt-1">
                            <Link href="/#about" onClick={() => setIsMenuOpen(false)} className="text-sm font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:text-lime-500 transition-colors">{t('BERANDA', 'HOME')}</Link>
                            <Link href="/#features" onClick={() => setIsMenuOpen(false)} className="text-sm font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:text-lime-500 transition-colors">{t('FITUR', 'FEATURES')}</Link>
                            <Link href="/#service" onClick={() => setIsMenuOpen(false)} className="text-sm font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:text-lime-500 transition-colors">{t('LAYANAN', 'SERVICES')}</Link>
                        </div>

                        <div className="h-px bg-neutral-200 dark:bg-neutral-800" />

                        <div className="flex flex-col gap-2.5">
                            <PwaControls variant="menu" onActionComplete={() => setIsMenuOpen(false)} />

                            {auth?.user ? (
                                <Link
                                    href={route('dashboard')}
                                    onClick={() => setIsMenuOpen(false)}
                                    className="w-full py-4 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-md text-xs font-black uppercase tracking-widest text-center active:scale-[0.98] transition-all"
                                >
                                    {t('BUKA DASHBOR', 'OPEN DASHBOARD')}
                                </Link>
                            ) : (
                                <Link
                                    href={route('login')}
                                    onClick={() => setIsMenuOpen(false)}
                                    className="w-full py-4 bg-lime-500 text-neutral-950 rounded-md text-xs font-black uppercase tracking-widest text-center active:scale-[0.98] transition-all"
                                >
                                    {t('MASUK KE V3RNET', 'LOGIN TO V3RNET')}
                                </Link>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </nav>
    );
}
