import { Head, Link } from '@inertiajs/react';
import {
    Activity,
    Code2,
    Globe,
    Radio,
    Smartphone,
    Terminal,
    Zap,
    ChevronRight,
} from 'lucide-react';
import { motion } from 'framer-motion';
import Navbar from '@/Components/Navbar';
import Footer from '@/Components/Footer';
import { useLang } from '@/lib/i18n';

export default function Welcome({ auth }: { auth: any }) {
    const { t } = useLang();

    return (
        <div className="min-h-screen bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans selection:bg-lime-500/30 overflow-x-hidden transition-colors duration-500">
            <Head title={`V3RNET — ${t('Jaringan Nomor Virtual & OTP Real-Time', 'Global Virtual Number & Live OTP Network')}`} />

            <Navbar auth={auth} />

            {/* Hero Section */}
            <section id="about" className="relative pt-[calc(env(safe-area-inset-top,0px)+7.5rem)] sm:pt-44 pb-16 sm:pb-20 px-4 sm:px-8 lg:px-24 min-h-[100dvh] flex flex-col items-center justify-center text-center overflow-hidden isolate">
                <div className="absolute left-1/2 -translate-x-1/2 w-screen top-0 h-[75vh] -z-20 pointer-events-none overflow-hidden opacity-75 dark:opacity-45">
                    <img
                        src="/images/background/star.gif"
                        alt="Background Effect"
                        className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-white dark:to-neutral-950" />
                </div>

                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.7 }}
                    className="max-w-5xl relative"
                >
                    <h1 className="text-4xl sm:text-6xl lg:text-8xl font-black tracking-tighter mb-6 sm:mb-8 leading-[0.9] uppercase">
                        {t('JARINGAN', 'ZERO-LATENCY')} <span className="text-lime-500 italic">{t('OTP CEPAT', 'OTP NETWORK')}</span>
                    </h1>
                    <p className="text-base sm:text-lg lg:text-xl text-neutral-500 dark:text-neutral-400 max-w-2xl mx-auto mb-10 sm:mb-12 font-medium leading-relaxed px-4">
                        {t(
                            'Platform manajemen nomor virtual real-time: pantau konsol trafik langsung, pilih daftar range terbaik, ambil nomor instan, dan terima kode OTP tanpa jeda.',
                            'Real-time virtual number control platform: monitor live traffic console, browse master range directories, request numbers instantly, and receive OTP codes without delay.'
                        )}
                    </p>

                    <div className="flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-5 px-4 mb-16">
                        <Link
                            href={auth?.user ? route('console') : route('login')}
                            className="w-full sm:w-auto px-10 py-5 bg-lime-500 hover:bg-lime-400 text-neutral-950 rounded-md font-black text-xs tracking-widest flex items-center justify-center gap-3 hover:scale-105 active:scale-95 transition-all shadow-2xl shadow-lime-500/30 uppercase"
                        >
                            <Terminal size={18} />
                            {auth?.user ? t('BUKA KONSOL LIVE', 'OPEN LIVE CONSOLE') : t('MASUK KE V3RNET', 'LOGIN V3RNET')}
                            <ChevronRight size={16} />
                        </Link>
                        <a
                            href="#features"
                            className="w-full sm:w-auto px-10 py-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100 rounded-md font-black text-xs tracking-widest flex items-center justify-center hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-all uppercase"
                        >
                            {t('LIHAT FITUR', 'EXPLORE MODULES')}
                        </a>
                    </div>
                </motion.div>

                {/* Live Telemetry Preview Card */}
                <motion.div
                    initial={{ opacity: 0, scale: 0.94, y: 30 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={{ duration: 0.8, delay: 0.15 }}
                    className="w-full max-w-6xl rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-100/80 dark:bg-neutral-900/70 p-4 sm:p-6 shadow-2xl relative backdrop-blur-xl"
                >
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-left">
                        {[
                            {
                                title: t('KONSOL LIVE', 'LIVE CONSOLE'),
                                desc: t('Aplikasi teratas, sebaran operator, Top Hit 30 menit & arus OTP global langsung.', 'Top apps, carrier distribution, 30m Top Hit Ranges & real-time global OTP feed.'),
                                icon: Radio,
                                badge: t('Real-Time', 'Real-Time'),
                            },
                            {
                                title: t('LIST PREFIX', 'LIST PREFIX'),
                                desc: t('Direktori prefix global lengkap yang terus diperbarui secara otomatis.', 'Complete global prefix directory updated automatically in real time.'),
                                icon: Globe,
                                badge: t('Rute Aktif', 'Live Routes'),
                            },
                            {
                                title: t('AMBIL NOMOR + OTP', 'GET NUMBER + OTP'),
                                desc: t('Pesan nomor virtual dengan cepat dan terima semua SMS OTP masuk secara instan.', 'Request virtual numbers quickly and capture incoming SMS OTP codes immediately.'),
                                icon: Smartphone,
                                badge: t('Cepat', 'Instant'),
                            },
                        ].map((card, i) => (
                            <div key={i} className="p-6 rounded-md bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
                                <div className="flex items-center justify-between mb-4">
                                    <div className="w-11 h-11 rounded-md bg-lime-500/10 border border-lime-500/20 flex items-center justify-center">
                                        <card.icon className="w-5 h-5 text-lime-500" />
                                    </div>
                                    <span className="px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-900 text-[10px] font-black uppercase tracking-widest text-lime-500">
                                        {card.badge}
                                    </span>
                                </div>
                                <h3 className="text-sm font-black uppercase tracking-wider mb-2">{card.title}</h3>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">{card.desc}</p>
                            </div>
                        ))}
                    </div>
                </motion.div>
            </section>

            {/* Features Section */}
            <section id="features" className="py-20 sm:py-28 px-4 sm:px-8 lg:px-24 bg-white dark:bg-neutral-950 relative isolate overflow-hidden">
                <div className="absolute inset-0 -z-10 pointer-events-none overflow-hidden">
                    <img
                        src="/images/background/bg.gif"
                        alt="V3RNET Modules Background"
                        className="w-full h-full object-cover opacity-35 dark:opacity-45"
                    />
                    <div className="absolute inset-0 bg-gradient-to-b from-white/80 via-white/65 to-white/85 dark:from-neutral-950/85 dark:via-neutral-950/60 dark:to-neutral-950/90" />
                </div>

                <div className="max-w-7xl mx-auto">
                    <div className="text-center mb-20">
                        <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">
                            {t('ARSITEKTUR OTOMATIS REAL-TIME', 'FULL REAL-TIME ARCHITECTURE')}
                        </span>
                        <h2 className="text-3xl sm:text-4xl font-black text-neutral-900 dark:text-white tracking-tighter uppercase mt-2 mb-4 italic">
                            {t('MODUL V3RNET', 'V3RNET MODULES')}
                        </h2>
                        <div className="w-12 h-1 bg-lime-500 mx-auto" />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {[
                            {
                                icon: Activity,
                                title: t('Aplikasi & Operator Aktif', 'Top Apps & Carrier Dist.'),
                                desc: t('Pantau aplikasi paling ramai (WhatsApp, Facebook, Telegram, Instagram) beserta sebaran operatornya.', 'Monitor top active apps (WhatsApp, Facebook, Telegram, Instagram) and live carrier breakdown.'),
                            },
                            {
                                icon: Zap,
                                title: t('Range Terpanas (30 Menit)', 'Top Hit Ranges (Last 30m)'),
                                desc: t('Deteksi otomatis prefix range dengan trafik OTP tertinggi dan tombol cepat langsung ambil nomor.', 'Automatically highlights highest-traffic ranges with one-click jump to Get Number.'),
                            },
                            {
                                icon: Terminal,
                                title: t('Konsol Sinkron Otomatis', 'Auto-Sync Global Console'),
                                desc: t('Pembaruan otomatis setiap 5 detik lengkap dengan filter cepat berdasarkan nomor, negara, dan aplikasi.', 'Auto-updates every 5 seconds with instant search by number, country, operator, and OTP.'),
                            },
                            {
                                icon: Globe,
                                title: t('Direktori List Prefix', 'List Prefix Directory'),
                                desc: t('Katalog rute global lengkap dengan logo aplikasi resmi tanpa daftar statis manual.', 'Full global routing directory with official service logos updated dynamically.'),
                            },
                            {
                                icon: Smartphone,
                                title: t('Ambil Nomor & Multi-OTP', 'Request & Multi-OTP Inbox'),
                                desc: t('Pesan nomor baru, filter status Berhasil/Menunggu/Gagal, dan salin kode OTP dalam satu klik.', 'Request numbers, filter Success/Pending/Failed status, and copy OTP codes in one click.'),
                            },
                            {
                                icon: Code2,
                                title: t('Keamanan Sisi Server', 'Server-Side Proxy Security'),
                                desc: t('Seluruh koneksi ke mesin inti diamankan di backend server sehingga kredensial tetap terlindungi.', 'All core engine requests are proxied through the backend server so keys never leak to browsers.'),
                            },
                        ].map((f, i) => (
                            <motion.div
                                key={i}
                                whileHover={{ y: -6 }}
                                className="p-8 bg-white dark:bg-neutral-950 rounded-md border border-neutral-200 dark:border-neutral-800 shadow-sm hover:border-lime-500/40 transition-all"
                            >
                                <div className="w-12 h-12 rounded-md bg-lime-500/10 flex items-center justify-center mb-5">
                                    <f.icon className="text-lime-500 w-6 h-6" />
                                </div>
                                <h3 className="text-lg font-black mb-3 text-neutral-900 dark:text-white uppercase tracking-tight">{f.title}</h3>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400 font-medium leading-relaxed">{f.desc}</p>
                            </motion.div>
                        ))}
                    </div>
                </div>
            </section>

            <Footer />
        </div>
    );
}
