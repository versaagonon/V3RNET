import { Link } from '@inertiajs/react';
import ApplicationLogo from '@/Components/ApplicationLogo';
import { useLang } from '@/lib/i18n';

export default function Footer({ onDark = false }: { onDark?: boolean }) {
    const { t } = useLang();

    return (
        <footer
            className={`w-full py-10 sm:py-14 border-t backdrop-blur-sm px-6 sm:px-8 lg:px-24 mt-14 sm:mt-20 pb-[calc(env(safe-area-inset-bottom,0px)+2.5rem)] ${
                onDark
                    ? 'border-neutral-800/70 bg-neutral-950/65 text-neutral-300'
                    : 'border-neutral-200/70 dark:border-neutral-800/40 bg-white/60 dark:bg-neutral-950/40'
            }`}
        >
            <div className="max-w-7xl mx-auto flex flex-col lg:flex-row justify-between items-center gap-6 sm:gap-10">
                <Link href="/" className="flex items-center gap-3">
                    <ApplicationLogo tone={onDark ? 'light' : 'auto'} className="flex items-center" />
                </Link>

                <div className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest text-center lg:text-left">
                    &copy; 2026 V3RNET GLOBAL OTP CORE. {t('SELURUH HAK CIPTA DILINDUNGI.', 'ALL RIGHTS RESERVED.')}
                </div>

                <div className="flex gap-8 text-[10px] items-center font-bold text-neutral-500 dark:text-neutral-400 uppercase tracking-widest">
                    <a href="https://t.me/V3rGGG" target="_blank" rel="noopener noreferrer" className="hover:text-lime-500 transition-colors">
                        @V3rGGG
                    </a>
                    <span className="text-lime-500 font-black">V4.0 LIVE</span>
                </div>
            </div>
        </footer>
    );
}
