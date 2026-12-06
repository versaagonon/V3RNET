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
            className={`pointer-events-auto relative overflow-hidden rounded-xl border backdrop-blur-2xl shadow-xl ${
                isSuccess
                    ? 'bg-neutral-950/92 dark:bg-neutral-900/95 border-lime-500/45 shadow-lime-500/10'
                    : 'bg-neutral-950/92 dark:bg-neutral-900/95 border-red-500/45 shadow-red-500/10'
            }`}
        >
            <div className="flex items-center gap-2.5 px-3 py-2 pr-8">
                <div
                    className={`flex-shrink-0 ${
                        isSuccess ? 'text-lime-400' : 'text-red-400'
                    }`}
                >
                    {isSuccess ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                </div>

                <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex items-center gap-2">
                        <p
                            className={`text-[10px] font-black uppercase tracking-wider truncate ${
                                isSuccess ? 'text-lime-400' : 'text-red-400'
                            }`}
                        >
                            {toast.title}
                        </p>
                        {toast.subtitle && (
                            <span className="font-mono text-[11px] font-black text-white truncate">
                                • {toast.subtitle}
                            </span>
                        )}
                    </div>

                    {toast.detail && (
                        <p className="mt-0.5 text-[10px] font-semibold text-neutral-300 leading-tight truncate">
                            {toast.detail}
                        </p>
                    )}
                </div>

                <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="Close notification"
                    className="absolute top-1/2 -translate-y-1/2 right-2 rounded-md p-1 text-neutral-400 hover:bg-white/10 hover:text-white transition-colors"
                >
                    <X size={13} />
                </button>
            </div>

            {/* Auto-close animated progress bar */}
            <motion.div
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: duration / 1000, ease: 'linear' }}
                style={{ transformOrigin: 'left' }}
                className={`h-[2px] w-full ${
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
