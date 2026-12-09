import { FormEventHandler, ReactNode, useMemo, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, router, useForm } from '@inertiajs/react';
import StyledSelect from '@/Components/StyledSelect';
import { useLang } from '@/lib/i18n';
import {
    Check,
    Clock,
    Eye,
    Megaphone,
    Pin,
    Search,
    Send,
    Trash2,
} from 'lucide-react';

interface AdminBroadcastRow {
    id: number;
    title: string;
    body: string;
    category: 'info' | 'update' | 'important' | 'maintenance' | string;
    target_audience: 'all' | 'vvip' | 'user' | string;
    is_pinned: boolean;
    reads_count: number;
    sender_name: string;
    created_at_iso?: string | null;
    created_ts: number;
}

interface BroadcastStats {
    total_messages: number;
    pinned_messages: number;
    total_recipients: number;
}

function formatDateTime(ts: number): string {
    if (!ts) return '-';
    try {
        return new Intl.DateTimeFormat('id-ID', {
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

export default function AnnouncementsIndex({
    messages = [],
    stats,
}: {
    messages: AdminBroadcastRow[];
    stats: BroadcastStats;
}) {
    const { t } = useLang();
    const [search, setSearch] = useState('');
    const [expandedId, setExpandedId] = useState<number | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
    const [sentFeedback, setSentFeedback] = useState(false);

    const { data, setData, post, processing, errors, reset } = useForm({
        title: '',
        body: '',
        category: 'info',
        target_audience: 'all',
        is_pinned: false,
    });

    const categoryOptions = useMemo(
        () => [
            { value: 'info', label: t('Informasi Umum', 'General Info') },
            { value: 'update', label: t('Pembaruan Sistem', 'System Update') },
            { value: 'important', label: t('Pemberitahuan Penting', 'Important Notice') },
            { value: 'maintenance', label: t('Jadwal Maintenance', 'Maintenance') },
        ],
        [t]
    );

    const audienceOptions = useMemo(
        () => [
            { value: 'all', label: t('Semua Pengguna', 'All Users') },
            { value: 'vvip', label: t('Khusus VVIP', 'VVIP Only') },
            { value: 'user', label: t('Pengguna Reguler', 'Standard Users') },
        ],
        [t]
    );

    const handleSubmit: FormEventHandler = (e) => {
        e.preventDefault();
        post(route('announcements.store'), {
            preserveScroll: true,
            onSuccess: () => {
                reset('title', 'body', 'is_pinned');
                setSentFeedback(true);
                window.setTimeout(() => setSentFeedback(false), 3000);
            },
        });
    };

    const handleDelete = (id: number) => {
        router.delete(route('announcements.destroy', id), {
            preserveScroll: true,
            onFinish: () => setConfirmDeleteId(null),
        });
    };

    const filteredMessages = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return messages;
        return messages.filter(
            (m) =>
                m.title.toLowerCase().includes(q) ||
                m.body.toLowerCase().includes(q) ||
                m.category.toLowerCase().includes(q)
        );
    }, [messages, search]);

    const categoryStyle = (cat: string) => {
        switch (cat) {
            case 'important':
                return {
                    label: t('Penting', 'Important'),
                    cls: 'bg-red-500/12 text-red-500 dark:text-red-400 border-red-500/25',
                };
            case 'update':
                return {
                    label: t('Pembaruan', 'Update'),
                    cls: 'bg-lime-500/12 text-lime-600 dark:text-lime-400 border-lime-500/25',
                };
            case 'maintenance':
                return {
                    label: t('Maintenance', 'Maintenance'),
                    cls: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25',
                };
            default:
                return {
                    label: t('Info', 'Info'),
                    cls: 'bg-neutral-500/10 text-neutral-600 dark:text-neutral-300 border-neutral-500/20',
                };
        }
    };

    const audienceLabel = (aud: string) => {
        if (aud === 'vvip') return 'VVIP';
        if (aud === 'user') return t('Reguler', 'Standard');
        return t('Semua Akun', 'All Users');
    };

    return (
        <div className="max-w-7xl mx-auto space-y-6 pb-10 w-full min-w-0">
            <Head title={t('Siaran Pesan', 'Broadcast Center')} />

            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                    <span className="text-[10px] font-black tracking-[0.28em] text-lime-500 uppercase">
                        {t('KOMUNIKASI OPERATOR', 'OPERATOR DISPATCH')}
                    </span>
                    <h1 className="mt-1 text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white uppercase italic tracking-tighter leading-none">
                        {t('SIARAN', 'BROADCAST')} <span className="text-lime-500">{t('NOTIFIKASI', 'MESSAGES')}</span>
                    </h1>
                </div>

                <div className="flex items-center gap-4 text-xs font-mono">
                    <div className="px-3.5 py-2 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                        <span className="text-neutral-400 mr-2">{t('Terkirim', 'Sent')}:</span>
                        <strong className="text-neutral-900 dark:text-white">{stats.total_messages}</strong>
                    </div>
                    <div className="px-3.5 py-2 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                        <span className="text-neutral-400 mr-2">{t('Target Akun', 'Accounts')}:</span>
                        <strong className="text-lime-500">{stats.total_recipients}</strong>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
                {/* Left Column: Composer */}
                <form
                    onSubmit={handleSubmit}
                    className="lg:col-span-5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-6 space-y-5 min-w-0"
                >
                    <div className="flex items-center justify-between pb-3.5 border-b border-neutral-200/70 dark:border-neutral-800">
                        <div className="flex items-center gap-2">
                            <Megaphone size={16} className="text-lime-500" />
                            <h2 className="text-xs font-black uppercase tracking-widest text-neutral-900 dark:text-white">
                                {t('Tulis Pesan Baru', 'Compose Message')}
                            </h2>
                        </div>
                        {sentFeedback && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-emerald-500">
                                <Check size={12} />
                                {t('Terkirim', 'Dispatched')}
                            </span>
                        )}
                    </div>

                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                {t('Judul Pesan', 'Subject / Title')}
                            </label>
                            <span className="text-[10px] font-mono text-neutral-400">
                                {data.title.length}/160
                            </span>
                        </div>
                        <input
                            type="text"
                            maxLength={160}
                            value={data.title}
                            onChange={(e) => setData('title', e.target.value)}
                            placeholder={t(
                                'Contoh: Rute Baru Telegram Aktif Hari Ini',
                                'e.g. New Telegram Routes Active Today'
                            )}
                            className="w-full px-3.5 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-sm font-bold text-neutral-900 dark:text-white outline-none focus:ring-2 focus:ring-lime-500"
                            required
                        />
                        {errors.title && (
                            <p className="mt-1 text-[11px] font-bold text-red-500">{errors.title}</p>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                            <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
                                {t('Kategori', 'Category')}
                            </label>
                            <StyledSelect
                                value={data.category}
                                onChange={(val) => setData('category', val)}
                                options={categoryOptions}
                                className="w-full"
                            />
                        </div>

                        <div>
                            <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
                                {t('Penerima', 'Audience')}
                            </label>
                            <StyledSelect
                                value={data.target_audience}
                                onChange={(val) => setData('target_audience', val)}
                                options={audienceOptions}
                                className="w-full"
                            />
                        </div>
                    </div>

                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                {t('Isi Pesan', 'Message Body')}
                            </label>
                            <span className="text-[10px] font-mono text-neutral-400">
                                {data.body.length}/5000
                            </span>
                        </div>
                        <textarea
                            rows={6}
                            maxLength={5000}
                            value={data.body}
                            onChange={(e) => setData('body', e.target.value)}
                            placeholder={t(
                                'Tulis detail pengumuman, instruksi penggunaan rute, atau jadwal pemeliharaan...',
                                'Write announcement details, routing instructions, or maintenance window...'
                            )}
                            className="w-full px-3.5 py-3 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm text-neutral-800 dark:text-neutral-200 leading-relaxed outline-none focus:ring-2 focus:ring-lime-500 resize-y"
                            required
                        />
                        {errors.body && (
                            <p className="mt-1 text-[11px] font-bold text-red-500">{errors.body}</p>
                        )}
                    </div>

                    <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 cursor-pointer select-none">
                        <div className="flex items-center gap-2.5">
                            <Pin
                                size={14}
                                className={data.is_pinned ? 'text-amber-500' : 'text-neutral-400'}
                            />
                            <div>
                                <span className="block text-xs font-bold text-neutral-800 dark:text-neutral-200">
                                    {t('Sematkan di urutan teratas', 'Pin to top of user inbox')}
                                </span>
                                <span className="block text-[10px] text-neutral-400">
                                    {t(
                                        'Pesan penting tetap tampil paling atas di popup lonceng.',
                                        'Keeps this notice at the top of the notification popup.'
                                    )}
                                </span>
                            </div>
                        </div>
                        <input
                            type="checkbox"
                            checked={data.is_pinned}
                            onChange={(e) => setData('is_pinned', e.target.checked)}
                            className="h-4 w-4 rounded border-neutral-300 text-lime-500 focus:ring-lime-500"
                        />
                    </label>

                    <button
                        type="submit"
                        disabled={processing || !data.title.trim() || !data.body.trim()}
                        className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-md bg-lime-500 hover:bg-lime-400 text-neutral-950 font-black text-xs uppercase tracking-widest transition-all shadow-lg shadow-lime-500/20 disabled:opacity-50"
                    >
                        <Send size={14} />
                        {processing
                            ? t('Mengirim Siaran...', 'Sending...')
                            : t('Kirim ke Pengguna', 'Send Broadcast')}
                    </button>
                </form>

                {/* Right Column: Sent History */}
                <div className="lg:col-span-7 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden min-w-0">
                    <div className="p-5 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <h2 className="text-xs font-black uppercase tracking-widest text-neutral-900 dark:text-white">
                            {t('Riwayat Pesan Terkirim', 'Sent History')} ({filteredMessages.length})
                        </h2>

                        <div className="relative w-full sm:w-64">
                            <Search
                                size={13}
                                className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400"
                            />
                            <input
                                type="text"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder={t('Cari judul atau isi...', 'Filter messages...')}
                                className="w-full pl-8 pr-3 py-1.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>
                    </div>

                    {filteredMessages.length === 0 ? (
                        <div className="p-12 text-center">
                            <p className="text-xs font-black uppercase tracking-widest text-neutral-500">
                                {t('Belum ada pesan siaran', 'No broadcast messages yet')}
                            </p>
                            <p className="mt-1 text-xs text-neutral-400">
                                {t(
                                    'Pesan yang Anda kirim melalui formulir di samping akan langsung muncul di lonceng navbar pengguna.',
                                    'Messages sent from the composer will immediately appear in users’ navbar bell.'
                                )}
                            </p>
                        </div>
                    ) : (
                        <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-[640px] overflow-y-auto">
                            {filteredMessages.map((msg) => {
                                const style = categoryStyle(msg.category);
                                const isExpanded = expandedId === msg.id;
                                const confirming = confirmDeleteId === msg.id;

                                return (
                                    <div
                                        key={msg.id}
                                        className="p-5 hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30 transition-colors"
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                                                    <span
                                                        className={`px-2 py-0.5 rounded border text-[9px] font-black uppercase tracking-wider ${style.cls}`}
                                                    >
                                                        {style.label}
                                                    </span>
                                                    <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-[9px] font-mono font-bold uppercase">
                                                        {audienceLabel(msg.target_audience)}
                                                    </span>
                                                    {msg.is_pinned && (
                                                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-amber-500">
                                                            <Pin size={11} />
                                                            Pin
                                                        </span>
                                                    )}
                                                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-neutral-400">
                                                        <Eye size={11} />
                                                        {msg.reads_count} {t('dibaca', 'read')}
                                                    </span>
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setExpandedId(isExpanded ? null : msg.id)
                                                    }
                                                    className="text-left block w-full group"
                                                >
                                                    <h3 className="text-sm font-black text-neutral-900 dark:text-white group-hover:text-lime-500 transition-colors break-words">
                                                        {msg.title}
                                                    </h3>
                                                    <p
                                                        className={`mt-1 text-xs text-neutral-600 dark:text-neutral-300 whitespace-pre-wrap break-words leading-relaxed ${
                                                            isExpanded ? '' : 'line-clamp-2'
                                                        }`}
                                                    >
                                                        {msg.body}
                                                    </p>
                                                </button>

                                                <div className="mt-2 flex items-center gap-3 text-[10px] font-mono text-neutral-400">
                                                    <span className="inline-flex items-center gap-1">
                                                        <Clock size={11} />
                                                        {formatDateTime(msg.created_ts)}
                                                    </span>
                                                    <span>• {msg.sender_name}</span>
                                                </div>
                                            </div>

                                            <div className="shrink-0 flex items-center gap-1.5">
                                                {confirming ? (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDelete(msg.id)}
                                                            className="px-2.5 py-1 rounded bg-red-500 text-white text-[10px] font-black uppercase tracking-wider hover:bg-red-600 transition-colors"
                                                        >
                                                            {t('Hapus', 'Confirm')}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setConfirmDeleteId(null)}
                                                            className="px-2 py-1 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-[10px] font-bold uppercase"
                                                        >
                                                            {t('Batal', 'Cancel')}
                                                        </button>
                                                    </>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => setConfirmDeleteId(msg.id)}
                                                        title={t('Hapus pesan', 'Delete message')}
                                                        className="p-2 rounded-md text-neutral-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

AnnouncementsIndex.layout = (page: ReactNode) => (
    <AuthenticatedLayout>{page}</AuthenticatedLayout>
);
