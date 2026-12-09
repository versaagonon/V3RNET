import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Maximize2, Minimize2, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { toggleAppFullscreen, triggerNativeInstall, usePwa } from '@/lib/pwa';
import { useLang } from '@/lib/i18n';

interface PwaControlsProps {
    variant?: 'navbar' | 'menu';
    onActionComplete?: () => void;
}

export default function PwaControls({ variant = 'navbar', onActionComplete }: PwaControlsProps) {
    const { canInstallNative, isIosInstallable, isStandalone, isFullscreen, supportsFullscreen } = usePwa();
    const { t } = useLang();
    const [showIosGuide, setShowIosGuide] = useState(false);

    const showInstallBtn = !isStandalone && (canInstallNative || isIosInstallable);

    const handleInstallClick = async () => {
        if (canInstallNative) {
            await triggerNativeInstall();
            onActionComplete?.();
            return;
        }
        if (isIosInstallable) {
            setShowIosGuide(true);
        }
    };

    const handleFullscreenClick = async () => {
        await toggleAppFullscreen();
        onActionComplete?.();
    };

    if (variant === 'menu') {
        return (
            <>
                {showInstallBtn && (
                    <button
                        type="button"
                        onClick={handleInstallClick}
                        className="w-full py-3.5 px-4 flex items-center justify-between bg-lime-500/15 border border-lime-500/40 rounded-md text-xs font-black uppercase tracking-widest text-lime-500 active:scale-[0.98] transition-all"
                    >
                        <span className="flex items-center gap-2.5">
                            <Smartphone size={16} />
                            {t('Install Aplikasi V3RNET', 'Install V3RNET App')}
                        </span>
                        <Download size={16} />
                    </button>
                )}

                {supportsFullscreen && (
                    <button
                        type="button"
                        onClick={handleFullscreenClick}
                        className="w-full py-3.5 px-4 flex items-center justify-between bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md text-xs font-black uppercase tracking-widest text-neutral-600 dark:text-neutral-300 active:scale-[0.98] transition-all"
                    >
                        <span>{isFullscreen ? t('Keluar Layar Penuh', 'Exit Fullscreen') : t('Mode Layar Penuh', 'Fullscreen Mode')}</span>
                        {isFullscreen ? <Minimize2 size={16} className="text-lime-500" /> : <Maximize2 size={16} className="text-lime-500" />}
                    </button>
                )}

                {showIosGuide && <IosInstallModal onClose={() => setShowIosGuide(false)} />}
            </>
        );
    }

    return (
        <>
            {showInstallBtn && (
                <button
                    type="button"
                    onClick={handleInstallClick}
                    className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 rounded-full bg-lime-500 hover:bg-lime-400 text-neutral-950 text-[10px] font-black uppercase tracking-wider transition-all shadow-md shadow-lime-500/20 active:scale-95 flex-shrink-0"
                    title={t('Install Aplikasi PWA Layar Penuh', 'Install Fullscreen PWA App')}
                >
                    <Download size={12} />
                    <span className="hidden sm:inline">{t('Install App', 'Install App')}</span>
                </button>
            )}

            {supportsFullscreen && (
                <button
                    type="button"
                    onClick={handleFullscreenClick}
                    className="hidden sm:inline-flex p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-colors flex-shrink-0"
                    title={isFullscreen ? t('Keluar Layar Penuh', 'Exit Fullscreen') : t('Layar Penuh', 'Fullscreen')}
                >
                    {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
            )}

            {showIosGuide && <IosInstallModal onClose={() => setShowIosGuide(false)} />}
        </>
    );
}

function IosInstallModal({ onClose }: { onClose: () => void }) {
    const { t } = useLang();

    if (typeof document === 'undefined') return null;

    return createPortal(
        <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 shadow-2xl relative mb-[env(safe-area-inset-bottom,0px)]">
                <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('Tutup', 'Close')}
                    className="absolute top-4 right-4 p-1.5 rounded-full text-neutral-400 hover:text-red-500 transition-colors"
                >
                    <X size={18} />
                </button>

                <div className="flex items-center gap-3 mb-4">
                    <img src="/icons/pwa-192x192.png" alt="V3RNET" className="w-12 h-12 rounded-xl" />
                    <div>
                        <h3 className="text-sm font-black uppercase tracking-tight text-neutral-900 dark:text-white">
                            {t('Install V3RNET di iOS', 'Install V3RNET on iOS')}
                        </h3>
                        <p className="text-[11px] font-semibold text-lime-500">
                            {t('Aplikasi Layar Penuh (PWA)', 'Fullscreen Web App')}
                        </p>
                    </div>
                </div>

                <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-300">
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-neutral-100 dark:bg-neutral-950">
                        <Share size={18} className="text-lime-500 flex-shrink-0" />
                        <span>
                            {t(
                                '1. Ketuk tombol Bagikan (Share) di bilah bawah Safari.',
                                '1. Tap the Share button in the Safari toolbar.'
                            )}
                        </span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-neutral-100 dark:bg-neutral-950">
                        <PlusSquare size={18} className="text-lime-500 flex-shrink-0" />
                        <span>
                            {t(
                                '2. Pilih "Tambah ke Layar Utama" (Add to Home Screen).',
                                '2. Select "Add to Home Screen" and tap Add.'
                            )}
                        </span>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={onClose}
                    className="mt-5 w-full py-3 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-widest transition-colors"
                >
                    {t('Mengerti', 'Got It')}
                </button>
            </div>
        </div>,
        document.body
    );
}
