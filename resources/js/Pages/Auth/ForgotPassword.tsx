import GuestLayout from '@/Layouts/GuestLayout';
import { Head, Link } from '@inertiajs/react';
import { motion } from 'framer-motion';
import { ArrowLeft, Send } from 'lucide-react';
import { useLang } from '@/lib/i18n';

export default function ForgotPassword({ status }: { status?: string }) {
    const { t } = useLang();

    return (
        <GuestLayout>
            <Head title={t('Atur Ulang Kata Sandi', 'Reset Password')} />

            <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-center mb-8"
            >
                <h1 className="text-xl sm:text-2xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase">
                    {t('ATUR ULANG KATA SANDI', 'RESET PASSWORD')}
                </h1>
                <p className="text-[10px] font-bold text-neutral-500 dark:text-neutral-400 tracking-[0.2em] uppercase mt-2 italic px-4">
                    {t('Silakan hubungi admin untuk mengatur ulang kata sandi akun Anda', 'Please contact admin to reset your account password')}
                </p>
            </motion.div>

            {status && (
                <div className="mb-6 p-4 bg-lime-500/10 border border-lime-500/20 rounded-md text-[11px] font-bold text-lime-600 dark:text-lime-500 text-center uppercase tracking-wider animate-pulse">
                    {status}
                </div>
            )}

            <div className="space-y-4">
                <a
                    href="https://t.me/V3rGGG"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-4 sm:py-5 bg-lime-600 hover:bg-lime-700 text-white rounded-md font-black text-[10px] tracking-[0.3em] transition-all shadow-xl shadow-lime-600/30 flex items-center justify-center gap-3 uppercase group"
                >
                    <Send size={16} className="group-hover:translate-x-1 group-hover:-translate-y-1 transition-transform" />
                    {t('HUBUNGI TELEGRAM @V3rGGG', 'CONTACT TELEGRAM @V3rGGG')}
                </a>

                <Link
                    href={route('login')}
                    className="flex items-center justify-center gap-2 text-[10px] font-black text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 transition-colors uppercase tracking-widest group"
                >
                    <ArrowLeft size={14} className="group-hover:-translate-x-1 transition-transform" />
                    {t('KEMBALI KE HALAMAN MASUK', 'BACK TO LOGIN')}
                </Link>
            </div>
        </GuestLayout>
    );
}
