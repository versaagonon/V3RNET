import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { LANG_OPTIONS, useLang } from '@/lib/i18n';

export default function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
    const { lang, setLang } = useLang();
    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
    const btnRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    const activeOpt = LANG_OPTIONS.find((o) => o.code === lang) ?? LANG_OPTIONS[0];

    const updateCoords = () => {
        if (typeof window === 'undefined' || !btnRef.current) return;
        const rect = btnRef.current.getBoundingClientRect();
        const width = 148;
        const clampedLeft = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
        setCoords({ top: rect.bottom + 8, left: clampedLeft });
    };

    useEffect(() => {
        if (!open) return;
        updateCoords();

        const onOutside = (e: MouseEvent) => {
            const target = e.target as Node;
            if (
                btnRef.current &&
                !btnRef.current.contains(target) &&
                (!menuRef.current || !menuRef.current.contains(target))
            ) {
                setOpen(false);
            }
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        const onResize = () => updateCoords();

        document.addEventListener('mousedown', onOutside);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('mousedown', onOutside);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onResize);
        };
    }, [open]);

    return (
        <>
            <button
                ref={btnRef}
                type="button"
                onClick={() => setOpen((prev) => !prev)}
                aria-expanded={open}
                title="ID / EN / 中文"
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-black uppercase tracking-widest text-neutral-700 dark:text-neutral-200 hover:border-lime-500/60 hover:text-lime-500 transition-colors flex-shrink-0"
            >
                {!compact && <Globe size={11} className="text-lime-500 hidden sm:inline" />}
                <span>{activeOpt.short}</span>
                <ChevronDown size={10} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
            </button>

            {typeof document !== 'undefined' &&
                createPortal(
                    <AnimatePresence>
                        {open && coords && (
                            <motion.div
                                ref={menuRef}
                                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                                transition={{ duration: 0.14, ease: 'easeOut' }}
                                style={{
                                    position: 'fixed',
                                    top: coords.top,
                                    left: coords.left,
                                    width: 148,
                                    zIndex: 1200,
                                }}
                                className="rounded-xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 shadow-2xl p-1.5 space-y-0.5"
                            >
                                {LANG_OPTIONS.map((opt) => {
                                    const isCurrent = opt.code === lang;
                                    return (
                                        <button
                                            key={opt.code}
                                            type="button"
                                            onClick={() => {
                                                setLang(opt.code);
                                                setOpen(false);
                                            }}
                                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[11px] font-black transition-colors ${
                                                isCurrent
                                                    ? 'bg-lime-500 text-neutral-950'
                                                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                            }`}
                                        >
                                            <span className="flex items-center gap-2">
                                                <span className="font-mono text-[10px] opacity-75">{opt.short}</span>
                                                <span>{opt.label}</span>
                                            </span>
                                            {isCurrent && <Check size={12} />}
                                        </button>
                                    );
                                })}
                            </motion.div>
                        )}
                    </AnimatePresence>,
                    document.body
                )}
        </>
    );
}
