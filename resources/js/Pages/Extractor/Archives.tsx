import { useEffect, useMemo, useState } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, router } from '@inertiajs/react';
import axios from 'axios';
import { useLang } from '@/lib/i18n';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    Copy,
    Crown,
    Download,
    FileText,
    Folder,
    FolderOpen,
    Loader2,
    Search,
    Trash2,
    User as UserIcon,
} from 'lucide-react';

interface ArchiveFileMeta {
    filename: string;
    username: string;
    country_code: string;
    captured_at: string;
    mtime: number;
    size_bytes: number;
    row_count: number;
}

interface ArchiveRow {
    no: number;
    user_id: string;
    phone: string;
    username: string;
    last_seen: string;
    is_premium: boolean;
    mutual_status: string;
    name: string;
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ExtractorArchives({ files: initialFiles }: { files: ArchiveFileMeta[] }) {
    const { t } = useLang();
    const [files, setFiles] = useState<ArchiveFileMeta[]>(initialFiles || []);
    const [folderFilter, setFolderFilter] = useState<string>('ALL');
    const [fileSearch, setFileSearch] = useState<string>('');

    const [selectedFile, setSelectedFile] = useState<string>(initialFiles?.[0]?.filename ?? '');
    const [loadingView, setLoadingView] = useState<boolean>(false);
    const [viewError, setViewError] = useState<string>('');
    const [rows, setRows] = useState<ArchiveRow[]>([]);
    const [activeMeta, setActiveMeta] = useState<ArchiveFileMeta | null>(initialFiles?.[0] ?? null);
    const [premiumCount, setPremiumCount] = useState<number>(0);
    const [regularCount, setRegularCount] = useState<number>(0);

    const [rowSearch, setRowSearch] = useState<string>('');
    const [tierFilter, setTierFilter] = useState<'ALL' | 'PREMIUM' | 'REGULAR'>('ALL');
    const [page, setPage] = useState<number>(1);
    const [copiedKey, setCopiedKey] = useState<string>('');
    const [deletingFile, setDeletingFile] = useState<string>('');

    const PAGE_SIZE = 50;

    const handleCopy = (val: string, key: string) => {
        if (!val) return;
        navigator.clipboard?.writeText(val);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1500);
    };

    const userFolders = useMemo(() => {
        const counts = new Map<string, number>();
        for (const f of files) {
            const u = f.username || '-';
            counts.set(u, (counts.get(u) ?? 0) + 1);
        }
        return Array.from(counts.entries())
            .map(([username, count]) => ({ username, count }))
            .sort((a, b) => a.username.localeCompare(b.username));
    }, [files]);

    const filteredFiles = useMemo(() => {
        const q = fileSearch.trim().toLowerCase();
        return files.filter((f) => {
            if (folderFilter !== 'ALL' && f.username !== folderFilter) return false;
            if (!q) return true;
            return (
                f.filename.toLowerCase().includes(q) ||
                f.username.toLowerCase().includes(q) ||
                f.country_code.toLowerCase().includes(q)
            );
        });
    }, [files, folderFilter, fileSearch]);

    const loadArchive = async (filename: string) => {
        if (!filename) {
            setRows([]);
            setActiveMeta(null);
            return;
        }
        setSelectedFile(filename);
        setLoadingView(true);
        setViewError('');
        setPage(1);
        try {
            const resp = await axios.get(route('v3rnet.api.extractor-archives.view', { file: filename }), {
                timeout: 15000,
            });
            if (resp.data?.ok) {
                setRows(resp.data.rows || []);
                setActiveMeta(resp.data.meta || null);
                setPremiumCount(Number(resp.data.premium_count || 0));
                setRegularCount(Number(resp.data.regular_count || 0));
            } else {
                setViewError(resp.data?.message || t('Gagal memuat arsip.', 'Failed to load archive.'));
            }
        } catch (err: any) {
            setViewError(err?.response?.data?.message || t('Gagal memuat file arsip.', 'Failed to load archive file.'));
        } finally {
            setLoadingView(false);
        }
    };

    useEffect(() => {
        if (initialFiles && initialFiles.length > 0) {
            loadArchive(initialFiles[0].filename);
        }
    }, []);

    const handleDeleteFile = async (filename: string) => {
        if (!confirm(t(`Hapus arsip ${filename}?`, `Delete archive ${filename}?`))) return;
        setDeletingFile(filename);
        try {
            const resp = await axios.delete(route('v3rnet.api.extractor-archives.delete'), {
                data: { file: filename },
            });
            if (resp.data?.ok) {
                const next = files.filter((f) => f.filename !== filename);
                setFiles(next);
                if (selectedFile === filename) {
                    if (next.length > 0) {
                        loadArchive(next[0].filename);
                    } else {
                        setSelectedFile('');
                        setRows([]);
                        setActiveMeta(null);
                    }
                }
            }
        } finally {
            setDeletingFile('');
        }
    };

    const filteredRows = useMemo(() => {
        const q = rowSearch.trim().toLowerCase();
        return rows.filter((r) => {
            if (tierFilter === 'PREMIUM' && !r.is_premium) return false;
            if (tierFilter === 'REGULAR' && r.is_premium) return false;
            if (!q) return true;
            return (
                r.phone.toLowerCase().includes(q) ||
                r.username.toLowerCase().includes(q) ||
                r.user_id.toLowerCase().includes(q) ||
                r.name.toLowerCase().includes(q) ||
                r.last_seen.toLowerCase().includes(q)
            );
        });
    }, [rows, rowSearch, tierFilter]);

    const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedRows = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredRows.slice(start, start + PAGE_SIZE);
    }, [filteredRows, safePage]);

    useEffect(() => {
        setPage(1);
    }, [rowSearch, tierFilter]);

    const allFilteredPhones = useMemo(
        () => filteredRows.map((r) => r.phone).filter((p) => p && p !== '-').join('\n'),
        [filteredRows]
    );

    return (
        <AuthenticatedLayout
            header={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-lg bg-lime-500/15 border border-lime-500/30 flex items-center justify-center text-lime-500">
                            <FolderOpen size={18} />
                        </div>
                        <div>
                            <h2 className="text-lg font-black tracking-tight text-neutral-900 dark:text-white">
                                {t('Arsip TG Extractor (Admin)', 'TG Extractor Archives (Admin)')}
                            </h2>
                            <p className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                                storage/app/extractor_archives • {files.length} {t('file tersimpan', 'archived files')}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => router.reload({ only: ['files'] })}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-neutral-100 dark:bg-neutral-800 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
                    >
                        {t('Refresh Folder', 'Refresh Folder')}
                    </button>
                </div>
            }
        >
            <Head title={t('Arsip TG Extractor', 'TG Extractor Archives')} />

            <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Left: Folder & File Browser */}
                    <div className="lg:col-span-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-3.5 space-y-3 h-fit">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
                                <Folder size={15} className="text-lime-500" />
                                {t('Folder Hasil Scrape', 'Scrape Archive Folder')}
                            </div>
                            <span className="px-2 py-0.5 rounded bg-lime-500/15 text-lime-600 dark:text-lime-400 font-mono text-[11px] font-black">
                                {filteredFiles.length}
                            </span>
                        </div>

                        {/* Search file */}
                        <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                type="text"
                                value={fileSearch}
                                onChange={(e) => setFileSearch(e.target.value)}
                                placeholder={t('Cari user, kode negara, atau nama file...', 'Search user, country code, or filename...')}
                                className="w-full pl-8 pr-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                            />
                        </div>

                        {/* Folder by Username */}
                        <div className="flex flex-wrap gap-1.5">
                            <button
                                type="button"
                                onClick={() => setFolderFilter('ALL')}
                                className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${
                                    folderFilter === 'ALL'
                                        ? 'bg-lime-500 text-neutral-950'
                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                }`}
                            >
                                ALL ({files.length})
                            </button>
                            {userFolders.map((uf) => (
                                <button
                                    key={uf.username}
                                    type="button"
                                    onClick={() => setFolderFilter(folderFilter === uf.username ? 'ALL' : uf.username)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition-all ${
                                        folderFilter === uf.username
                                            ? 'bg-lime-500 text-neutral-950'
                                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-400'
                                    }`}
                                >
                                    <Folder size={11} />
                                    <span>{uf.username}</span>
                                    <span className="opacity-70 font-mono">({uf.count})</span>
                                </button>
                            ))}
                        </div>

                        {/* File list */}
                        <div className="space-y-1.5 max-h-[540px] overflow-y-auto pr-1">
                            {filteredFiles.length > 0 ? (
                                filteredFiles.map((f) => {
                                    const isActive = selectedFile === f.filename;
                                    return (
                                        <div
                                            key={f.filename}
                                            className={`group rounded-lg border p-2.5 transition-all cursor-pointer ${
                                                isActive
                                                    ? 'border-lime-500 bg-lime-500/10'
                                                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 hover:border-lime-500/50'
                                            }`}
                                            onClick={() => loadArchive(f.filename)}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-1.5">
                                                        <FileText size={13} className={isActive ? 'text-lime-500' : 'text-neutral-400'} />
                                                        <span className="text-xs font-black text-neutral-900 dark:text-white truncate">
                                                            {f.username}
                                                        </span>
                                                        {f.country_code !== '-' && (
                                                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono text-[10px] font-bold">
                                                                +{f.country_code}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                                                        {f.filename}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                                                        <span>{f.captured_at}</span>
                                                        <span>•</span>
                                                        <span className="text-lime-600 dark:text-lime-400 font-bold">
                                                            {f.row_count} {t('kontak', 'contacts')}
                                                        </span>
                                                        <span>•</span>
                                                        <span>{formatBytes(f.size_bytes)}</span>
                                                    </div>
                                                </div>

                                                <div
                                                    className="flex items-center gap-1 flex-shrink-0"
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    <a
                                                        href={route('v3rnet.api.extractor-archives.download', { file: f.filename })}
                                                        title={t('Download .txt', 'Download .txt')}
                                                        className="p-1.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
                                                    >
                                                        <Download size={13} />
                                                    </a>
                                                    <button
                                                        type="button"
                                                        disabled={deletingFile === f.filename}
                                                        onClick={() => handleDeleteFile(f.filename)}
                                                        title={t('Hapus arsip', 'Delete archive')}
                                                        className="p-1.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-red-500 hover:text-white transition-colors disabled:opacity-50"
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })
                            ) : (
                                <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
                                    {t('Belum ada file arsip extractor.', 'No extractor archive files yet.')}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Right: Extractor Table Viewer */}
                    <div className="lg:col-span-8 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
                        {/* Top Toolbar */}
                        <div className="p-3.5 border-b border-neutral-200 dark:border-neutral-800 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="text-sm font-black text-neutral-900 dark:text-white truncate">
                                        {activeMeta ? activeMeta.filename : t('Pilih file dari folder', 'Select a file from the folder')}
                                    </div>
                                    {activeMeta && (
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-0.5">
                                            <span>User: <strong className="text-neutral-800 dark:text-neutral-200">{activeMeta.username}</strong></span>
                                            <span>•</span>
                                            <span>Total: <strong className="text-lime-500">{rows.length}</strong></span>
                                            <span>•</span>
                                            <span>Premium: <strong className="text-amber-400">{premiumCount}</strong></span>
                                            <span>•</span>
                                            <span>Biasa: <strong>{regularCount}</strong></span>
                                        </div>
                                    )}
                                </div>

                                {activeMeta && (
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            disabled={filteredRows.length === 0}
                                            onClick={() => handleCopy(allFilteredPhones, 'copy-all-phones')}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-neutral-100 dark:bg-neutral-800 hover:bg-lime-500 hover:text-neutral-950 transition-colors disabled:opacity-40"
                                        >
                                            {copiedKey === 'copy-all-phones' ? <Check size={13} /> : <Copy size={13} />}
                                            {copiedKey === 'copy-all-phones'
                                                ? t('Tersalin!', 'Copied!')
                                                : t('Salin Semua Nomor', 'Copy All Numbers')}
                                        </button>
                                        <a
                                            href={route('v3rnet.api.extractor-archives.download', { file: activeMeta.filename })}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black bg-lime-500 text-neutral-950 hover:bg-lime-400 transition-colors"
                                        >
                                            <Download size={13} />
                                            .TXT
                                        </a>
                                    </div>
                                )}
                            </div>

                            {activeMeta && (
                                <div className="flex flex-col sm:flex-row gap-2">
                                    <div className="relative flex-1">
                                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                                        <input
                                            type="text"
                                            value={rowSearch}
                                            onChange={(e) => setRowSearch(e.target.value)}
                                            placeholder={t('Filter nomor, username, ID, nama, last seen...', 'Filter phone, username, ID, name, last seen...')}
                                            className="w-full pl-8 pr-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:ring-2 focus:ring-lime-500"
                                        />
                                    </div>
                                    <div className="flex items-center gap-1">
                                        {(['ALL', 'PREMIUM', 'REGULAR'] as const).map((tier) => (
                                            <button
                                                key={tier}
                                                type="button"
                                                onClick={() => setTierFilter(tier)}
                                                className={`px-2.5 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                                    tierFilter === tier
                                                        ? 'bg-lime-500 text-neutral-950'
                                                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                }`}
                                            >
                                                {tier === 'ALL' ? t('Semua', 'All') : tier === 'PREMIUM' ? 'Premium' : t('Biasa', 'Regular')}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Table Body */}
                        {loadingView ? (
                            <div className="py-16 flex items-center justify-center gap-2 text-xs font-bold text-neutral-500">
                                <Loader2 size={16} className="animate-spin text-lime-500" />
                                {t('Memuat data tabel...', 'Loading table data...')}
                            </div>
                        ) : viewError ? (
                            <div className="py-14 text-center text-xs font-bold text-red-400">{viewError}</div>
                        ) : pagedRows.length > 0 ? (
                            <>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left border-collapse">
                                        <thead>
                                            <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/60 text-[10px] font-black uppercase tracking-widest text-neutral-500">
                                                <th className="py-2.5 px-3 sm:px-4 w-12">No.</th>
                                                <th className="py-2.5 px-3 sm:px-4">{t('Nomor HP', 'Phone Number')}</th>
                                                <th className="py-2.5 px-3 sm:px-4">Username</th>
                                                <th className="py-2.5 px-3 sm:px-4">ID • Status</th>
                                                <th className="py-2.5 px-3 sm:px-4">Last Seen</th>
                                                <th className="py-2.5 px-3 sm:px-4">Mutual</th>
                                                <th className="py-2.5 px-3 sm:px-4 text-right">{t('Salin', 'Copy')}</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80 text-xs">
                                            {pagedRows.map((row) => (
                                                <tr
                                                    key={`${row.user_id}-${row.no}`}
                                                    className={
                                                        row.is_premium
                                                            ? 'bg-gradient-to-r from-amber-500/[0.12] via-yellow-500/[0.06] to-transparent border-l-4 border-l-amber-400'
                                                            : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                                                    }
                                                >
                                                    <td className="py-2.5 px-3 sm:px-4 font-mono font-bold text-neutral-500">{row.no}</td>
                                                    <td className="py-2.5 px-3 sm:px-4 font-mono font-black">
                                                        <span className={row.is_premium ? 'text-amber-400' : 'text-neutral-900 dark:text-white'}>
                                                            {row.phone}
                                                        </span>
                                                    </td>
                                                    <td className="py-2.5 px-3 sm:px-4 font-mono">
                                                        <span className={row.username !== '-' ? 'text-cyan-400 font-bold' : 'text-neutral-500'}>
                                                            {row.username}
                                                        </span>
                                                    </td>
                                                    <td className="py-2.5 px-3 sm:px-4">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                                                                {row.user_id}
                                                            </span>
                                                            {row.is_premium ? (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-300 text-neutral-950 text-[9px] font-black uppercase tracking-wider">
                                                                    <Crown size={10} />
                                                                    PREMIUM
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 text-[9px] font-black uppercase tracking-wider">
                                                                    <UserIcon size={10} />
                                                                    {t('BIASA', 'REGULAR')}
                                                                </span>
                                                            )}
                                                        </div>
                                                        {row.name && row.name !== '-' && (
                                                            <div className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate max-w-[180px] mt-0.5">
                                                                {row.name}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-3 sm:px-4 whitespace-nowrap">
                                                        <span
                                                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                                                                row.last_seen === 'Online'
                                                                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                                                    : row.last_seen === 'Long time ago'
                                                                    ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                                                                    : row.last_seen === 'Recently'
                                                                    ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                                                                    : 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                                                            }`}
                                                        >
                                                            {row.last_seen}
                                                        </span>
                                                    </td>
                                                    <td className="py-2.5 px-3 sm:px-4 font-mono text-[10px] text-neutral-500 dark:text-neutral-400">
                                                        {row.mutual_status}
                                                    </td>
                                                    <td className="py-2.5 px-3 sm:px-4 text-right">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopy(row.phone !== '-' ? row.phone : row.username, `row-${row.no}`)}
                                                            className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-lime-500 hover:text-neutral-950 transition-colors"
                                                            title={t('Salin', 'Copy')}
                                                        >
                                                            {copiedKey === `row-${row.no}` ? <Check size={12} /> : <Copy size={12} />}
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {totalPages > 1 && (
                                    <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs">
                                        <span className="font-mono text-neutral-500">
                                            {t('Halaman', 'Page')} {safePage} / {totalPages} ({filteredRows.length} {t('baris', 'rows')})
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                disabled={safePage <= 1}
                                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                                className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 disabled:opacity-40"
                                            >
                                                <ChevronLeft size={14} />
                                            </button>
                                            <button
                                                type="button"
                                                disabled={safePage >= totalPages}
                                                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                                className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 disabled:opacity-40"
                                            >
                                                <ChevronRight size={14} />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </>
                        ) : (
                            <div className="py-16 text-center text-xs text-neutral-500 dark:text-neutral-400">
                                {t('Tidak ada data untuk ditampilkan.', 'No data to display.')}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </AuthenticatedLayout>
    );
}
