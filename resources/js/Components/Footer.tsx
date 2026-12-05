import { Link } from '@inertiajs/react';
import ApplicationLogo from '@/Components/ApplicationLogo';
import { useLang } from '@/lib/i18n';

export default function Footer() {
    const { t } = useLang();

    return (
        <footer className="w-full py-12 sm:py-16 border-t border-neutral-200/10 dark:border-neutral-800/30 bg-white/5 dark:bg-neutral-950/5 backdrop-blur-sm px-8 lg:px-24 mt-20">
            <div className="max-w-7xl mx-auto flex flex-col lg:flex-row justify-between items-center gap-10">
                <Link href="/" className="flex items-center gap-3">
                    <ApplicationLogo className="flex items-center" />
                </Link>

                <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest text-center lg:text-left">
                    &copy; 2026 V3RNET GLOBAL OTP CORE. {t('SELURUH HAK CIPTA DILINDUNGI.', 'ALL RIGHTS RESERVED.')}
                </div>

                <div className="flex gap-8 text-[10px] items-center font-bold text-neutral-500 uppercase tracking-widest">
                    <a href="https://t.me/V3rGGG" target="_blank" rel="noopener noreferrer" className="hover:text-lime-500 transition-colors">@V3rGGG</a>
                    <span className="text-lime-500 font-black">V4.0 LIVE</span>
                </div>
            </div>
        </footer>
    );
}
