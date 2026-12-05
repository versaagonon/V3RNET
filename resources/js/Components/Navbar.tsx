import { Link } from '@inertiajs/react';
import { Sun, Moon, Menu, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import ApplicationLogo from '@/Components/ApplicationLogo';
import { LiquidGlass } from '@liquidglass/react';
import { useLang } from '@/lib/i18n';

export default function Navbar({ auth }: { auth?: any }) {
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const { lang, toggleLang, t } = useLang();

    useEffect(() => {
        const savedTheme = localStorage.getItem('theme');
        if (savedTheme === 'light') {
            setIsDarkMode(false);
            document.documentElement.classList.remove('dark');
        } else {
            setIsDarkMode(true);
            document.documentElement.classList.add('dark');
        }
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

    return (
        <nav className="fixed top-3 w-full z-[200] h-12 flex items-center justify-center px-4 sm:px-8">
            <LiquidGlass
                borderRadius={100}
                blur={4}
                contrast={1.1}
                brightness={1}
                saturation={1.2}
                shadowIntensity={0}
                displacementScale={1}
                elasticity={0.6}
                className="w-full max-w-7xl h-11 bg-white/70 dark:bg-neutral-900/70 border border-neutral-200/50 dark:border-neutral-800/50 backdrop-blur-md relative z-[201]"
            >
                <div className="w-full h-full flex items-center justify-between px-6 sm:px-12">
                    <Link href="/" className="flex items-center gap-2 sm:gap-3">
                        <ApplicationLogo className="flex items-center" />
                    </Link>

                    <div className="flex items-center gap-3 sm:gap-6">
                        <div className="hidden lg:flex items-center gap-8 text-xs font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                            <Link href="/#about" className="hover:text-lime-600 transition-colors">{t('Beranda', 'Home')}</Link>
                            <Link href="/#features" className="hover:text-lime-600 transition-colors">{t('Fitur', 'Features')}</Link>
                            <Link href="/#service" className="hover:text-lime-600 transition-colors">{t('Layanan', 'Services')}</Link>
                        </div>

                        <button
                            onClick={toggleLang}
                            className="hidden lg:inline-flex px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[10px] font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:text-lime-500 transition-colors"
                            title={t('Ganti ke English', 'Switch to Indonesian')}
                        >
                            {lang === 'id' ? 'ID' : 'EN'}
                        </button>

                        <button
                            onClick={toggleTheme}
                            className="hidden lg:block p-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-lime-600 transition-colors"
                        >
                            {isDarkMode ? <Sun size={18} /> : <Moon size={18} />}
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
                                className="hidden lg:block px-8 py-1.5 bg-lime-600 text-white rounded-full text-[10px] sm:text-xs font-black tracking-widest hover:bg-lime-700 hover:scale-105 active:scale-95 transition-all"
                            >
                                {t('MASUK', 'LOGIN')}
                            </Link>
                        )}

                        <button
                            onClick={() => setIsMenuOpen(!isMenuOpen)}
                            className="lg:hidden p-2 text-neutral-600 dark:text-neutral-400 hover:text-lime-600 transition-colors"
                        >
                            {isMenuOpen ? <X size={24} /> : <Menu size={24} />}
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
                        transition={{ duration: 0.15, ease: "easeOut" }}
                        className="absolute top-16 left-2 right-2 z-[210] lg:hidden rounded-md bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-5 flex flex-col gap-6 shadow-2xl"
                    >
                        <div className="flex flex-col gap-5 px-3 pt-2">
                            <Link href="/#about" onClick={() => setIsMenuOpen(false)} className="text-sm font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-300 hover:text-lime-600 transition-colors">{t('BERANDA', 'HOME')}</Link>
                            <Link href="/#features" onClick={() => setIsMenuOpen(false)} className="text-sm font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-300 hover:text-lime-600 transition-colors">{t('FITUR', 'FEATURES')}</Link>
                            <Link href="/#service" onClick={() => setIsMenuOpen(false)} className="text-sm font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-300 hover:text-lime-600 transition-colors">{t('LAYANAN', 'SERVICES')}</Link>
                        </div>

                        <div className="h-px bg-neutral-200 dark:bg-neutral-800 mx-2" />

                        <div className="flex flex-col gap-3">
                            <button
                                onClick={toggleLang}
                                className="w-full py-4 px-6 flex items-center justify-between bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md text-xs font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-400 active:scale-[0.98] transition-all"
                            >
                                {t('BAHASA', 'LANGUAGE')}
                                <span className="text-lime-500 font-black">{lang === 'id' ? 'INDONESIA (ID)' : 'ENGLISH (EN)'}</span>
                            </button>

                            <button
                                onClick={() => {
                                    toggleTheme();
                                    setIsMenuOpen(false);
                                }}
                                className="w-full py-4 px-6 flex items-center justify-between bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md text-xs font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-400 active:scale-[0.98] transition-all"
                            >
                                {t('GANTI TEMA', 'SWITCH THEME')}
                                <span className="text-lime-600">
                                    {isDarkMode ? <Sun size={20} /> : <Moon size={20} />}
                                </span>
                            </button>

                            {auth?.user ? (
                                <Link
                                    href={route('dashboard')}
                                    onClick={() => setIsMenuOpen(false)}
                                    className="w-full py-5 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-md text-xs font-black uppercase tracking-widest text-center active:scale-[0.98] transition-all"
                                >
                                    {t('DASHBOR', 'DASHBOARD')}
                                </Link>
                            ) : (
                                <Link
                                    href={route('login')}
                                    onClick={() => setIsMenuOpen(false)}
                                    className="w-full py-5 bg-lime-600 text-white rounded-md text-xs font-black uppercase tracking-widest text-center active:scale-[0.98] transition-all"
                                >
                                    {t('MASUK', 'LOGIN')}
                                </Link>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </nav>
    );
}
