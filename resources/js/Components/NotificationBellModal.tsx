import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePage } from '@inertiajs/react';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import {
    ArrowLeft,
    Bell,
    CheckCheck,
    ChevronRight,
    Clock,
    Pin,
    X,
} from 'lucide-react';
import { NotificationItem, NotificationPayload, PageProps } from '@/types';
import { useLang } from '@/lib/i18n';

function formatRelative(ts: number, t: (id: string, en: string) => string): string {
    if (!ts) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 45) return t('baru saja', 'just now');
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return t(`${mins}m lalu`, `${mins}m ago`);
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t(`${hours}j lalu`, `${hours}h ago`);
    const days = Math.floor(hours / 24);
    if (days < 30) return t(`${days}h lalu`, `${days}d ago`);
    return new Date(ts).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}

function formatFullLocalDate(ts: number, lang: string): string {
    if (!ts) return '';
    try {
        const locale = lang === 'zh' ? 'zh-CN' : lang === 'en' ? 'en-US' : 'id-ID';
        return new Intl.DateTimeFormat(locale, {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).format(new Date(ts));
    } catch {
        return new Date(ts).toLocaleString();
    }
}

function categoryMeta(
    category: string,
    t: (id: string, en: string) => string
): { label: string; badgeClass: string } {
    switch (category) {
        case 'important':
            return {
                label: t('Penting', 'Important'),
                badgeClass: 'bg-red-500/12 text-red-500 dark:text-red-400 border-red-500/25',
            };
        case 'update':
            return {
                label: t('Pembaruan', 'Update'),
                badgeClass: 'bg-lime-500/12 text-lime-600 dark:text-lime-400 border-lime-500/25',
            };
        case 'maintenance':
            return {
                label: t('Pemeliharaan', 'Maintenance'),
                badgeClass: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25',
            };
        default:
            return {
                label: t('Info', 'Info'),
                badgeClass: 'bg-neutral-500/10 text-neutral-600 dark:text-neutral-300 border-neutral-500/20',
            };
    }
}

export default function NotificationBellModal() {
    const { lang, t } = useLang();
    const shared = usePage<PageProps>().props.notifications;

    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState<'all' | 'unread'>('all');
    const [selectedId, setSelectedId] = useState<number | null>(null);
    const [items, setItems] = useState<NotificationItem[]>(shared?.items ?? []);
    const [unreadCount, setUnreadCount] = useState<number>(shared?.unread_count ?? 0);
    const [markingAll, setMarkingAll] = useState(false);

    // Keep state synced whenever Inertia navigates or reloads shared props
    useEffect(() => {
        if (shared) {
            setItems(shared.items ?? []);
            setUnreadCount(shared.unread_count ?? 0);
        }
    }, [shared]);

    const fetchLatest = useCallback(async () => {
        try {
            const resp = await axios.get<NotificationPayload>(route('v3rnet.api.notifications'), {
                timeout: 6000,
            });
            if (resp.data && Array.isArray(resp.data.items)) {
                setItems(resp.data.items);
                setUnreadCount(Number(resp.data.unread_count ?? 0));
            }
        } catch {
            // Silently ignore transient network hiccups
        }
    }, []);

    // Lightweight background sync every 45s while tab is visible
    useEffect(() => {
        const id = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchLatest();
            }
        }, 45000);
        return () => window.clearInterval(id);
    }, [fetchLatest]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (selectedId !== null) {
                    setSelectedId(null);
                } else {
                    setOpen(false);
                }
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open, selectedId]);

    const handleOpenModal = () => {
        setSelectedId(null);
        setOpen(true);
        fetchLatest();
    };

    const handleSelectMessage = async (msg: NotificationItem) => {
        setSelectedId(msg.id);
        if (!msg.is_read) {
            setItems((prev) =>
                prev.map((m) => (m.id === msg.id ? { ...m, is_read: true } : m))
            );
            setUnreadCount((prev) => Math.max(0, prev - 1));
            try {
                const resp = await axios.post(route('v3rnet.api.notifications.read', msg.id));
                if (typeof resp.data?.unread_count === 'number') {
                    setUnreadCount(resp.data.unread_count);
                }
            } catch {
                // Keep optimistic UI state
            }
        }
    };

    const handleMarkAllRead = async () => {
        if (unreadCount === 0 || markingAll) return;
        setMarkingAll(true);
        setItems((prev) => prev.map((m) => ({ ...m, is_read: true })));
        setUnreadCount(0);
        try {
            await axios.post(route('v3rnet.api.notifications.read-all'));
        } finally {
            setMarkingAll(false);
        }
    };

    const filteredItems = useMemo(() => {
        if (tab === 'unread') {
            return items.filter((m) => !m.is_read);
        }
        return items;
    }, [items, tab]);

    const selectedItem = useMemo(
        () => items.find((m) => m.id === selectedId) ?? null,
        [items, selectedId]
    );

    const modalContent = (
        <AnimatePresence>
            {open && (
                <div className="fixed inset-0 z-[1200] flex items-center justify-center p-3.5 sm:p-5">
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.15 }}
                        onClick={() => setOpen(false)}
                        className="fixed inset-0 bg-black/65 backdrop-blur-[3px]"
                    />

                    <motion.div
                        initial={{ opacity: 0, y: 12, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 10, scale: 0.98 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        role="dialog"
                        aria-modal="true"
                        className="relative z-10 w-full max-w-lg max-h-[78dvh] flex flex-col rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl shadow-black/50 overflow-hidden"
                    >
                        {/* Top Bar */}
                        <div className="shrink-0 px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 bg-neutral-50/70 dark:bg-neutral-950/50">
                            {selectedItem ? (
                                <button
                                    type="button"
                                    onClick={() => setSelectedId(null)}
                                    className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-neutral-600 dark:text-neutral-300 hover:text-lime-500 transition-colors"
                                >
                                    <ArrowLeft size={14} />
                                    {t('Kembali', 'Back')}
                                </button>
                            ) : (
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <Bell size={15} className="text-lime-500 shrink-0" />
                                    <h3 className="text-xs font-black uppercase tracking-widest text-neutral-900 dark:text-white truncate">
                                        {t('Pesan & Pengumuman', 'Notifications')}
                                    </h3>
                                    {unreadCount > 0 && (
                                        <span className="px-1.5 py-0.5 rounded bg-lime-500 text-neutral-950 text-[10px] font-mono font-black leading-none">
                                            {unreadCount}
                                        </span>
                                    )}
                                </div>
                            )}

                            <div className="flex items-center gap-2">
                                {!selectedItem && unreadCount > 0 && (
                                    <button
                                        type="button"
                                        disabled={markingAll}
                                        onClick={handleMarkAllRead}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider text-lime-600 dark:text-lime-400 hover:bg-lime-500/10 transition-colors disabled:opacity-50"
                                    >
                                        <CheckCheck size={13} />
                                        {t('Tandai Dibaca', 'Mark All Read')}
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => setOpen(false)}
                                    aria-label="Close"
                                    className="p-1.5 rounded-md text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition-colors"
                                >
                                    <X size={15} />
                                </button>
                            </div>
                        </div>

                        {/* Filter Strip (only on list view when items exist) */}
                        {!selectedItem && items.length > 0 && (
                            <div className="shrink-0 px-5 py-2 border-b border-neutral-200/70 dark:border-neutral-800/80 flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider">
                                <div className="inline-flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => setTab('all')}
                                        className={`px-2.5 py-1 rounded transition-colors ${
                                            tab === 'all'
                                                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                                                : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                                        }`}
                                    >
                                        {t('Semua', 'All')} ({items.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setTab('unread')}
                                        className={`px-2.5 py-1 rounded transition-colors ${
                                            tab === 'unread'
                                                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                                                : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                                        }`}
                                    >
                                        {t('Belum Dibaca', 'Unread')} ({unreadCount})
                                    </button>
                                </div>

                                <span className="text-[10px] font-mono font-semibold text-neutral-400 normal-case">
                                    {t('Klik pesan untuk membaca', 'Select a message to read')}
                                </span>
                            </div>
                        )}

                        {/* Scrollable Body (bounded height so modal never stretches down the screen) */}
                        <div className="flex-1 overflow-y-auto overscroll-contain">
                            {selectedItem ? (
                                <div className="p-5 sm:p-6 space-y-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            {(() => {
                                                const meta = categoryMeta(selectedItem.category, t);
                                                return (
                                                    <span
                                                        className={`px-2 py-0.5 rounded border text-[10px] font-black uppercase tracking-wider ${meta.badgeClass}`}
                                                    >
                                                        {meta.label}
                                                    </span>
                                                );
                                            })()}
                                            {selectedItem.is_pinned && (
                                                <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-500">
                                                    <Pin size={11} />
                                                    {t('Disematkan', 'Pinned')}
                                                </span>
                                            )}
                                        </div>

                                        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-400">
                                            <Clock size={12} />
                                            {formatFullLocalDate(selectedItem.created_ts, lang)}
                                        </span>
                                    </div>

                                    <div>
                                        <h4 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white tracking-tight leading-snug">
                                            {selectedItem.title}
                                        </h4>
                                        <p className="mt-1 text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                                            {t('Oleh', 'From')}: <span className="text-lime-500">{selectedItem.sender_name}</span>
                                        </p>
                                    </div>

                                    <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm text-neutral-700 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed">
                                        {selectedItem.body}
                                    </div>
                                </div>
                            ) : filteredItems.length === 0 ? (
                                <div className="px-6 py-12 text-center">
                                    <p className="text-xs font-black uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                                        {tab === 'unread'
                                            ? t('Tidak ada pesan belum dibaca', 'No unread notifications')
                                            : t('Belum ada pesan masuk', 'No notifications yet')}
                                    </p>
                                    <p className="mt-1 text-[11px] text-neutral-400">
                                        {t(
                                            'Pengumuman terbaru dari admin akan muncul di sini.',
                                            'Announcements from the administrator will appear here.'
                                        )}
                                    </p>
                                </div>
                            ) : (
                                <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                                    {filteredItems.map((msg) => {
                                        const meta = categoryMeta(msg.category, t);
                                        return (
                                            <button
                                                key={msg.id}
                                                type="button"
                                                onClick={() => handleSelectMessage(msg)}
                                                className={`w-full text-left px-5 py-3.5 transition-colors flex items-start justify-between gap-3 group ${
                                                    !msg.is_read
                                                        ? 'bg-lime-500/[0.04] dark:bg-lime-500/[0.05] hover:bg-lime-500/[0.08]'
                                                        : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                                                }`}
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-2 mb-1">
                                                        {!msg.is_read && (
                                                            <span className="w-1.5 h-1.5 rounded-full bg-lime-500 shrink-0" />
                                                        )}
                                                        <span
                                                            className={`px-1.5 py-0.5 rounded border text-[9px] font-black uppercase tracking-wider shrink-0 ${meta.badgeClass}`}
                                                        >
                                                            {meta.label}
                                                        </span>
                                                        {msg.is_pinned && (
                                                            <Pin size={11} className="text-amber-500 shrink-0" />
                                                        )}
                                                        <span className="text-[10px] font-mono text-neutral-400 ml-auto shrink-0">
                                                            {formatRelative(msg.created_ts, t)}
                                                        </span>
                                                    </div>

                                                    <p
                                                        className={`text-xs truncate ${
                                                            !msg.is_read
                                                                ? 'font-black text-neutral-900 dark:text-white'
                                                                : 'font-bold text-neutral-700 dark:text-neutral-300'
                                                        }`}
                                                    >
                                                        {msg.title}
                                                    </p>
                                                    <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 line-clamp-1">
                                                        {msg.body}
                                                    </p>
                                                </div>

                                                <ChevronRight
                                                    size={14}
                                                    className="mt-3 text-neutral-400 group-hover:text-lime-500 group-hover:translate-x-0.5 transition-all shrink-0"
                                                />
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );

    return (
        <>
            <button
                type="button"
                onClick={handleOpenModal}
                aria-label={t('Notifikasi', 'Notifications')}
                title={t('Pesan & Pengumuman', 'Notifications')}
                className="relative p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:text-lime-500 transition-colors"
            >
                <Bell size={17} />
                {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-lime-500 text-neutral-950 text-[9px] font-mono font-black flex items-center justify-center leading-none ring-2 ring-white dark:ring-neutral-900">
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {typeof document !== 'undefined' ? createPortal(modalContent, document.body) : null}
        </>
    );
}
