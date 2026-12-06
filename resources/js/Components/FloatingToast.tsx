import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

export interface FloatingToastItem {
    id: string;
    type: 'success' | 'error';
    title: string;
    subtitle?: string;
    detail?: string;
    durationMs?: number;
}

interface FloatingToastStackProps {
    toasts: FloatingToastItem[];
    onDismiss: (id: string) => void;
}

function ToastCard({
    toast,
    onDismiss,
}: {
    toast: FloatingToastItem;
    onDismiss: (id: string) => void;
}) {
    const duration = toast.durationMs ?? 4500;
    const isSuccess = toast.type === 'success';

    useEffect(() => {
        const timer = window.setTimeout(() => {
            onDismiss(toast.id);
        }, duration);
        return () => window.clearTimeout(timer);
    }, [toast.id, duration, onDismiss]);

    return (
        <motion.div
            layout
            initial={{ opacity: 0, x: 120, scale: 0.94 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 140, scale: 0.92 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28, mass: 0.85 }}
            className={`pointer-events-auto relative overflow-hidden rounded-2xl border backdrop-blur-2xl shadow-2xl ${
                isSuccess
                    ? 'bg-neutral-950/90 dark:bg-neutral-900/95 border-lime-500/45 shadow-lime-500/15'
                    : 'bg-neutral-950/92 dark:bg-neutral-900/95 border-red-500/45 shadow-red-500/15'
            }`}
        >
            <div className="flex items-start gap-3 p-3.5 pr-9">
                <div
                    className={`mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border ${
                        isSuccess
                            ? 'bg-lime-500/15 border-lime-500/35 text-lime-400'
                            : 'bg-red-500/15 border-red-500/35 text-red-400'
                    }`}
                >
                    {isSuccess ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                </div>

                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <span
                            className={`h-2 w-2 rounded-full ${
                                isSuccess ? 'bg-lime-400 animate-pulse' : 'bg-red-500 animate-pulse'
                            }`}
                        />
                        <p
                            className={`text-[11px] font-black uppercase tracking-wider truncate ${
                                isSuccess ? 'text-lime-400' : 'text-red-400'
                            }`}
                        >
                            {toast.title}
                        </p>
                    </div>

                    {toast.subtitle && (
                        <p className="mt-1 font-mono text-sm font-black text-white truncate">
                            {toast.subtitle}
                        </p>
                    )}

                    {toast.detail && (
                        <p className="mt-0.5 text-[11px] font-semibold text-neutral-300 leading-snug line-clamp-2">
                            {toast.detail}
                        </p>
                    )}
                </div>

                <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="Close notification"
                    className="absolute top-2.5 right-2.5 rounded-lg p-1 text-neutral-400 hover:bg-white/10 hover:text-white transition-colors"
                >
                    <X size={14} />
                </button>
            </div>

            {/* Auto-close animated progress bar */}
            <motion.div
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: duration / 1000, ease: 'linear' }}
                style={{ transformOrigin: 'left' }}
                className={`h-[3px] w-full ${
                    isSuccess ? 'bg-gradient-to-r from-lime-400 to-emerald-400' : 'bg-gradient-to-r from-red-500 to-rose-400'
                }`}
            />
        </motion.div>
    );
}

export default function FloatingToastStack({ toasts, onDismiss }: FloatingToastStackProps) {
    return (
        <div className="fixed top-[calc(env(safe-area-inset-top,0px)+5.15rem)] right-3 sm:right-6 z-[1100] w-[calc(100vw-1.5rem)] max-w-sm pointer-events-none flex flex-col gap-2.5">
            <AnimatePresence initial={false} mode="popLayout">
                {toasts.map((toast) => (
                    <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
                ))}
            </AnimatePresence>
        </div>
    );
}
