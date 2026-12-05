import { useEffect, FormEventHandler } from 'react';
import GuestLayout from '@/Layouts/GuestLayout';
import { Head, Link, useForm } from '@inertiajs/react';
import { Mail, Lock, LogIn, AlertCircle, Loader2 } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { useLang } from '@/lib/i18n';

function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export default function Login({ status, canResetPassword }: { status?: string; canResetPassword: boolean }) {
    const { t } = useLang();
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
                <h1 className="text-xl sm:text-2xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase">
                    {t('MASUK V3RNET CORE', 'V3RNET CORE LOGIN')}
                </h1>
                <p className="text-[10px] font-bold text-neutral-500 dark:text-neutral-400 tracking-[0.2em] uppercase mt-2 italic">
                    {t('Rute Nomor Global & OTP Langsung', 'Global Number Routing & Live OTP')}
                </p>
            </div>

            {status && (
                <div className="mb-4 flex items-center gap-2 p-3 bg-lime-500/10 border border-lime-500/20 rounded-md text-[10px] font-bold text-lime-500 uppercase">
                    <AlertCircle size={14} />
                    {status}
                </div>
            )}

            <form onSubmit={submit} className="w-full space-y-5 sm:space-y-6">
                <div className="space-y-4">
                    <div>
                        <label className="block text-[10px] font-black text-neutral-500 dark:text-neutral-400 uppercase mb-2 ml-1">
                            {t('EMAIL', 'EMAIL')}
                        </label>
                        <div className="relative group">
                            <div className="absolute inset-y-0 left-0 pl-4 sm:pl-5 flex items-center pointer-events-none text-neutral-500 group-focus-within:text-lime-500 transition-colors">
                                <Mail className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                            </div>
                            <input
                                id="email"
                                type="email"
                                name="email"
                                value={data.email}
                                className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md pl-10 sm:pl-12 pr-4 py-3 sm:py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-700"
                                placeholder="admin@v3rnet.io"
                                autoComplete="username"
                                onChange={(e) => setData('email', e.target.value)}
                                required
                            />
                        </div>
                        {errors.email && <p className="text-red-500 text-[10px] mt-2 font-bold italic ml-1">{'>'} {errors.email}</p>}
                    </div>

                    <div>
                        <div className="flex items-center justify-between mb-2 px-1">
                            <label className="block text-[10px] font-black text-neutral-500 dark:text-neutral-400 uppercase">
                                {t('KATA SANDI', 'PASSWORD')}
                            </label>
                            {canResetPassword && (
                                <Link
                                    href={route('password.request')}
                                    className="text-[9px] font-bold text-lime-600 hover:text-lime-500 transition-colors uppercase tracking-widest"
                                >
                                    {t('Lupa sandi?', 'Forgot password?')}
                                </Link>
                            )}
                        </div>
                        <div className="relative group">
                            <div className="absolute inset-y-0 left-0 pl-4 sm:pl-5 flex items-center pointer-events-none text-neutral-500 group-focus-within:text-lime-500 transition-colors">
                                <Lock className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                            </div>
                            <input
                                id="password"
                                type="password"
                                name="password"
                                value={data.password}
                                className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md pl-10 sm:pl-12 pr-4 py-3 sm:py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all text-neutral-900 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-700"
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
                            <div className={cn(
                                "w-4 h-4 rounded border transition-all duration-200 flex items-center justify-center",
                                data.remember ? "bg-lime-600 border-lime-600" : "bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800"
                            )}>
                                {data.remember && <div className="w-1.5 h-1.5 bg-white rounded-full shadow-sm" />}
                            </div>
                        </div>
                        <span className="ms-3 text-[10px] font-bold text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-600 dark:group-hover:text-neutral-300 transition-colors uppercase tracking-widest">
                            {t('Ingat Sesi Masuk', 'Remember Me')}
                        </span>
                    </label>
                </div>

                <button
                    disabled={processing}
                    className="w-full py-4 sm:py-5 bg-lime-600 hover:bg-lime-700 text-white rounded-md font-black text-[10px] tracking-[0.3em] transition-all shadow-xl shadow-lime-600/30 flex items-center justify-center gap-3 uppercase group"
                >
                    {processing ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                        <>
                            <LogIn size={16} className="group-hover:translate-x-1 transition-transform" />
                            {t('MASUK', 'SIGN IN')}
                        </>
                    )}
                </button>
            </form>
            <div className="text-[10px] text-center font-bold text-neutral-400 uppercase tracking-widest mt-6">
                {t('Lupa atau belum punya akun?', 'Forgot or need an account?')} <br />
                <a href="https://t.me/V3rGGG" target="_blank" rel="noopener noreferrer" className="text-lime-500 hover:text-lime-400 transition-colors">
                    {t('HUBUNGI ADMIN @V3rGGG', 'CONTACT ADMIN @V3rGGG')}
                </a>
            </div>
        </GuestLayout>
    );
}
