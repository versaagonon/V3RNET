import { useEffect, useState, FormEventHandler } from 'react';
import GuestLayout from '@/Layouts/GuestLayout';
import { Head, Link, useForm, usePage } from '@inertiajs/react';
import { User, Lock, LogIn, AlertCircle, Loader2, ShieldAlert, Send } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { useLang } from '@/lib/i18n';

function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export default function Login({ status, canResetPassword }: { status?: string; canResetPassword: boolean }) {
    const { t } = useLang();
    const pageProps = usePage().props as unknown as {
        banned_notice?: { reason?: string; banned_at?: string | null } | null;
        site_links?: {
            community_url: string;
            admin_username: string;
            admin_handle: string;
            admin_url: string;
        };
    };
    const siteLinks = pageProps?.site_links || {
        community_url: 'https://t.me/+dKKBQ4CTVvRlNjA1',
        admin_username: 'V3rGGG',
        admin_handle: '@V3rGGG',
        admin_url: 'https://t.me/V3rGGG',
    };
    const [bannedPopup, setBannedPopup] = useState<{ reason?: string; banned_at?: string | null } | null>(
        pageProps.banned_notice || null
    );

    useEffect(() => {
        if (pageProps.banned_notice) {
            setBannedPopup(pageProps.banned_notice);
        }
    }, [pageProps.banned_notice]);
    const { data, setData, post, processing, errors, reset } = useForm({
        email: '',
        password: '',
        remember: false as boolean,
    });

    useEffect(() => {
        return () => {
            reset('password');
        };
    }, []);

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        post(route('login'));
    };

    return (
        <GuestLayout>
            <Head title={t('Masuk V3RNET', 'V3RNET Login')} />

            <div className="text-center mb-6 sm:mb-8">
                <h1 className="text-xl sm:text-2xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase italic">
                    {t('MASUK V3RNET CORE', 'V3RNET CORE LOGIN')}
                </h1>
                <p className="text-[10px] font-bold text-neutral-500 dark:text-neutral-400 tracking-[0.2em] uppercase mt-2 italic">
                    {t('Rute Nomor Global & OTP Langsung', 'Global Number Routing & Live OTP')}
                </p>
            </div>

            {status && (
                <div className="mb-4 flex items-center gap-2 p-3 bg-lime-500/10 border border-lime-500/20 rounded-md text-[10px] font-bold text-lime-600 dark:text-lime-500 uppercase">
                    <AlertCircle size={14} />
                    {status}
                </div>
            )}

            <form onSubmit={submit} className="w-full space-y-5 sm:space-y-6">
                <div className="space-y-4">
                    <div>
                        <label className="block text-[10px] font-black text-neutral-600 dark:text-neutral-400 uppercase mb-2 ml-1 tracking-wider">
                            {t('EMAIL ATAU USERNAME', 'EMAIL OR USERNAME')}
                        </label>
                        <div className="relative group">
                            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-neutral-400 group-focus-within:text-lime-500 transition-colors">
                                <User className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                            </div>
                            <input
                                id="email"
                                type="text"
                                name="email"
                                value={data.email}
                                className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md pl-11 pr-4 py-3.5 text-sm focus:ring-2 focus:ring-lime-500 focus:border-lime-500 outline-none transition-all text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-700"
                                placeholder={t('username atau email', 'username or email')}
                                autoComplete="username"
                                autoCapitalize="none"
                                autoCorrect="off"
                                onChange={(e) => setData('email', e.target.value)}
                                required
                            />
                        </div>
                        {errors.email && <p className="text-red-500 text-[10px] mt-2 font-bold italic ml-1">{'>'} {errors.email}</p>}
                    </div>

                    <div>
                        <div className="flex items-center justify-between mb-2 px-1">
                            <label className="block text-[10px] font-black text-neutral-600 dark:text-neutral-400 uppercase tracking-wider">
                                {t('KATA SANDI', 'PASSWORD')}
                            </label>
                            {canResetPassword && (
                                <Link
                                    href={route('password.request')}
                                    className="text-[9px] font-bold text-lime-600 dark:text-lime-500 hover:text-lime-400 transition-colors uppercase tracking-widest"
                                >
                                    {t('Lupa sandi?', 'Forgot password?')}
                                </Link>
                            )}
                        </div>
                        <div className="relative group">
                            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-neutral-400 group-focus-within:text-lime-500 transition-colors">
                                <Lock className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                            </div>
                            <input
                                id="password"
                                type="password"
                                name="password"
                                value={data.password}
                                className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md pl-11 pr-4 py-3.5 text-sm focus:ring-2 focus:ring-lime-500 focus:border-lime-500 outline-none transition-all text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-700"
                                placeholder="••••••••"
                                autoComplete="current-password"
                                onChange={(e) => setData('password', e.target.value)}
                                required
                            />
                        </div>
                        {errors.password && <p className="text-red-500 text-[10px] mt-2 font-bold italic">{'>'} {errors.password}</p>}
                    </div>
                </div>

                <div className="flex items-center px-1">
                    <label className="flex items-center cursor-pointer group">
                        <div className="relative">
                            <input
                                type="checkbox"
                                name="remember"
                                checked={data.remember}
                                onChange={(e) => setData('remember', e.target.checked)}
                                className="sr-only"
                            />
                            <div
                                className={cn(
                                    'w-4 h-4 rounded border transition-all duration-200 flex items-center justify-center',
                                    data.remember
                                        ? 'bg-lime-500 border-lime-500'
                                        : 'bg-neutral-50 dark:bg-neutral-950 border-neutral-300 dark:border-neutral-700'
                                )}
                            >
                                {data.remember && <div className="w-1.5 h-1.5 bg-neutral-950 rounded-full shadow-sm" />}
                            </div>
                        </div>
                        <span className="ms-3 text-[10px] font-bold text-neutral-600 dark:text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-neutral-200 transition-colors uppercase tracking-widest">
                            {t('Ingat Sesi Masuk', 'Remember Me')}
                        </span>
                    </label>
                </div>

                <button
                    disabled={processing}
                    className="w-full py-4 bg-lime-500 hover:bg-lime-400 text-neutral-950 rounded-md font-black text-xs tracking-[0.25em] transition-all shadow-xl shadow-lime-500/25 flex items-center justify-center gap-3 uppercase group active:scale-[0.99]"
                >
                    {processing ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                        <>
                            <LogIn size={16} className="group-hover:translate-x-1 transition-transform" />
                            {t('MASUK SEKARANG', 'SIGN IN')}
                        </>
                    )}
                </button>
            </form>

            <div className="mt-6 space-y-2.5">
                <p className="text-[10px] text-center font-bold text-neutral-500 dark:text-neutral-400 uppercase tracking-widest">
                    {t('Lupa atau belum punya akun?', 'Forgot or need an account?')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <a
                        href={siteLinks.community_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-400 text-[10px] font-black uppercase tracking-wider transition-all"
                    >
                        <Send size={13} />
                        {t('Groupchat Community', 'Community Group')}
                    </a>
                    <a
                        href={siteLinks.admin_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-md bg-lime-500/15 hover:bg-lime-500/25 border border-lime-500/35 text-lime-500 text-[10px] font-black uppercase tracking-wider transition-all"
                    >
                        <Send size={13} />
                        {t(`Admin ${siteLinks.admin_handle}`, `Admin ${siteLinks.admin_handle}`)}
                    </a>
                </div>
            </div>

            {bannedPopup && (
                <div
                    className="fixed inset-0 z-[999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
                    onClick={() => setBannedPopup(null)}
                >
                    <div
                        className="w-full max-w-md rounded-2xl bg-neutral-950 border border-red-500/50 p-6 shadow-2xl shadow-red-600/20 space-y-4 text-center"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="mx-auto w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-500">
                            <ShieldAlert size={28} />
                        </div>
                        <div className="space-y-1">
                            <h2 className="text-lg font-black uppercase tracking-wider text-red-500">
                                {t('AKUN ANDA DIBANNED', 'ACCOUNT BANNED')}
                            </h2>
                            <p className="text-xs text-neutral-400">
                                {t(
                                    'Akses akun Anda telah dinonaktifkan oleh Administrator.',
                                    'Your account access has been suspended by an Administrator.'
                                )}
                            </p>
                        </div>
                        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-left space-y-1">
                            <div className="text-[10px] font-black uppercase tracking-widest text-red-400">
                                {t('Alasan Banned:', 'Ban Reason:')}
                            </div>
                            <div className="text-xs font-bold text-white break-words">
                                {bannedPopup.reason || t('Akun dibanned oleh Administrator.', 'Account banned by Administrator.')}
                            </div>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <a
                                href={siteLinks.admin_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 py-2.5 px-4 rounded-xl bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-all"
                            >
                                {t(`Hubungi Admin ${siteLinks.admin_handle}`, `Contact Admin ${siteLinks.admin_handle}`)}
                            </a>
                            <button
                                type="button"
                                onClick={() => setBannedPopup(null)}
                                className="py-2.5 px-4 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-black uppercase tracking-wider transition-all"
                            >
                                {t('Tutup', 'Close')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </GuestLayout>
    );
}
