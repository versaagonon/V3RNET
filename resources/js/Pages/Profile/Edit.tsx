import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { PageProps } from '@/types';
import { Head, router, usePage } from '@inertiajs/react';
import DeleteUserForm from './Partials/DeleteUserForm';
import UpdatePasswordForm from './Partials/UpdatePasswordForm';
import UpdateProfileInformationForm from './Partials/UpdateProfileInformationForm';
import { useLang } from '@/lib/i18n';
import { ReactNode, useRef, useState } from 'react';
import {
    Camera,
    CheckCircle2,
    Clock,
    Crown,
    KeyRound,
    Mail,
    Phone,
    ShieldCheck,
    Trash2,
    Upload,
    User as UserIcon,
    AlertTriangle,
} from 'lucide-react';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5MB

export default function Edit({
    mustVerifyEmail,
    status,
}: PageProps<{ mustVerifyEmail: boolean; status?: string }>) {
    const { t } = useLang();
    const user = usePage<PageProps>().props.auth.user;
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [avatarUploading, setAvatarUploading] = useState(false);
    const [avatarError, setAvatarError] = useState<string | null>(null);
    const [avatarSuccess, setAvatarSuccess] = useState<string | null>(null);

    const activeAvatar = previewUrl || user.avatar_url || null;

    const initials = (user.name || 'OP')
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('');

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setAvatarError(null);
        setAvatarSuccess(null);

        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(file.type)) {
            setAvatarError(
                t(
                    'Format file harus JPG, PNG, atau WEBP.',
                    'File format must be JPG, PNG, or WEBP.'
                )
            );
            e.target.value = '';
            return;
        }

        if (file.size > MAX_AVATAR_BYTES) {
            setAvatarError(
                t(
                    'Ukuran foto maksimal 5 MB. File yang dipilih terlalu besar.',
                    'Maximum photo size is 5 MB. Selected file is too large.'
                )
            );
            e.target.value = '';
            return;
        }

        const objectUrl = URL.createObjectURL(file);
        setPreviewUrl(objectUrl);
        setAvatarUploading(true);

        router.post(
            route('profile.avatar.update'),
            { avatar: file },
            {
                forceFormData: true,
                preserveScroll: true,
                onSuccess: () => {
                    setAvatarSuccess(
                        t('Foto profil berhasil diperbarui.', 'Profile photo updated successfully.')
                    );
                    setPreviewUrl(null);
                },
                onError: (errors) => {
                    setAvatarError(
                        errors.avatar ||
                            t('Gagal mengunggah foto profil.', 'Failed to upload profile photo.')
                    );
                    setPreviewUrl(null);
                },
                onFinish: () => {
                    setAvatarUploading(false);
                    if (fileInputRef.current) {
                        fileInputRef.current.value = '';
                    }
                },
            }
        );
    };

    const handleRemoveAvatar = () => {
        setAvatarError(null);
        setAvatarSuccess(null);
        setAvatarUploading(true);

        router.delete(route('profile.avatar.destroy'), {
            preserveScroll: true,
            onSuccess: () => {
                setPreviewUrl(null);
                setAvatarSuccess(
                    t('Foto profil berhasil dihapus.', 'Profile photo removed.')
                );
            },
            onFinish: () => setAvatarUploading(false),
        });
    };

    const expiryLabel = user.expired_at
        ? new Date(user.expired_at).toLocaleDateString('id-ID', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
          })
        : t('SEUMUR HIDUP', 'LIFETIME');

    return (
        <div className="max-w-7xl mx-auto space-y-6 pb-10">
            <Head title={t('Profil Operator', 'Operator Profile')} />

            {/* Operator Hero Header */}
            <div className="relative overflow-hidden rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-sm">
                <div className="h-28 sm:h-32 bg-gradient-to-r from-neutral-950 via-neutral-900 to-lime-950/60 relative overflow-hidden">
                    <div
                        className="absolute inset-0 opacity-20"
                        style={{
                            backgroundImage:
                                'radial-gradient(circle at 1px 1px, rgba(132,204,22,0.5) 1px, transparent 0)',
                            backgroundSize: '20px 20px',
                        }}
                    />
                    <div className="absolute top-4 right-5 flex items-center gap-2">
                        {user.is_admin ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-lime-500/20 border border-lime-500/40 text-lime-400 text-[10px] font-black uppercase tracking-widest">
                                <ShieldCheck size={12} />
                                {t('Admin Utama', 'Root Operator')}
                            </span>
                        ) : user.role === 'vvip' ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-400 text-[10px] font-black uppercase tracking-widest">
                                <Crown size={12} />
                                VVIP
                            </span>
                        ) : (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-800 border border-neutral-700 text-neutral-300 text-[10px] font-black uppercase tracking-widest">
                                <UserIcon size={12} />
                                {t('Operator', 'Operator')}
                            </span>
                        )}
                    </div>
                </div>

                <div className="px-6 sm:px-8 pb-7">
                    <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 -mt-14 sm:-mt-16 relative z-10">
                        <div className="flex flex-col sm:flex-row sm:items-end gap-5">
                            {/* Avatar Box */}
                            <div className="relative group w-28 h-28 sm:w-32 sm:h-32 rounded-2xl bg-neutral-900 border-4 border-white dark:border-neutral-900 shadow-xl overflow-hidden flex items-center justify-center flex-shrink-0">
                                {activeAvatar ? (
                                    <img
                                        src={activeAvatar}
                                        alt={user.name}
                                        className="w-full h-full object-cover"
                                    />
                                ) : (
                                    <div className="w-full h-full bg-gradient-to-br from-lime-500/20 to-neutral-900 flex items-center justify-center text-3xl font-black text-lime-400 tracking-tighter">
                                        {initials || <UserIcon size={36} />}
                                    </div>
                                )}

                                <button
                                    type="button"
                                    disabled={avatarUploading}
                                    onClick={() => fileInputRef.current?.click()}
                                    className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 text-white text-[10px] font-black uppercase tracking-wider cursor-pointer"
                                >
                                    <Camera size={18} className="text-lime-400" />
                                    <span>{t('Ganti Foto', 'Change')}</span>
                                </button>
                            </div>

                            <div className="pt-1 sm:pb-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2.5">
                                    <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-neutral-900 dark:text-white uppercase italic">
                                        {user.name}
                                    </h1>
                                    {user.username && (
                                        <span className="px-2.5 py-0.5 rounded-md bg-lime-500/15 border border-lime-500/30 text-lime-600 dark:text-lime-400 text-xs font-mono font-black lowercase">
                                            @{user.username}
                                        </span>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                                    <span className="inline-flex items-center gap-1.5">
                                        <Mail size={13} className="text-lime-500" />
                                        {user.email}
                                    </span>
                                    {user.phone_number && (
                                        <span className="inline-flex items-center gap-1.5 font-mono">
                                            <Phone size={13} className="text-cyan-500" />
                                            {user.phone_number}
                                        </span>
                                    )}
                                    <span className="inline-flex items-center gap-1.5">
                                        <Clock size={13} className="text-amber-500" />
                                        {t('Berlaku:', 'Valid Until:')} <strong className="text-neutral-800 dark:text-neutral-200">{expiryLabel}</strong>
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Avatar Upload Controls */}
                        <div className="flex flex-wrap items-center gap-2.5">
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={handleFileChange}
                            />
                            <button
                                type="button"
                                disabled={avatarUploading}
                                onClick={() => fileInputRef.current?.click()}
                                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 font-black text-[11px] uppercase tracking-wider transition-all shadow-lg shadow-lime-500/20 disabled:opacity-50"
                            >
                                <Upload size={14} />
                                {avatarUploading
                                    ? t('Mengunggah...', 'Uploading...')
                                    : t('Upload Foto (Max 5MB)', 'Upload Photo (Max 5MB)')}
                            </button>

                            {user.avatar_url && (
                                <button
                                    type="button"
                                    disabled={avatarUploading}
                                    onClick={handleRemoveAvatar}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-red-500/15 hover:text-red-500 border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 font-black text-[11px] uppercase tracking-wider transition-colors disabled:opacity-50"
                                >
                                    <Trash2 size={14} />
                                    {t('Hapus', 'Remove')}
                                </button>
                            )}
                        </div>
                    </div>

                    {(avatarError || avatarSuccess) && (
                        <div
                            className={`mt-4 px-4 py-2.5 rounded-lg border text-xs font-bold flex items-center gap-2 ${
                                avatarError
                                    ? 'bg-red-500/10 border-red-500/30 text-red-500'
                                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                            }`}
                        >
                            {avatarError ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
                            <span>{avatarError || avatarSuccess}</span>
                        </div>
                    )}
                </div>
            </div>

            {/* Settings Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Profile Info */}
                <div className="lg:col-span-7 p-6 sm:p-8 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-sm">
                    <div className="flex items-center gap-2.5 mb-5 pb-4 border-b border-neutral-200/70 dark:border-neutral-800">
                        <div className="p-2 rounded-lg bg-lime-500/15 text-lime-500">
                            <UserIcon size={16} />
                        </div>
                        <span className="text-[11px] font-black uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                            {t('Identitas Operator', 'Operator Identity')}
                        </span>
                    </div>
                    <UpdateProfileInformationForm
                        mustVerifyEmail={mustVerifyEmail}
                        status={status}
                    />
                </div>

                {/* Security */}
                <div className="lg:col-span-5 space-y-6">
                    <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-sm">
                        <div className="flex items-center gap-2.5 mb-5 pb-4 border-b border-neutral-200/70 dark:border-neutral-800">
                            <div className="p-2 rounded-lg bg-cyan-500/15 text-cyan-500">
                                <KeyRound size={16} />
                            </div>
                            <span className="text-[11px] font-black uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                                {t('Keamanan Akses', 'Access Security')}
                            </span>
                        </div>
                        <UpdatePasswordForm />
                    </div>

                    <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-neutral-900 border border-red-500/25 shadow-sm">
                        <div className="flex items-center gap-2.5 mb-5 pb-4 border-b border-red-500/20">
                            <div className="p-2 rounded-lg bg-red-500/15 text-red-500">
                                <AlertTriangle size={16} />
                            </div>
                            <span className="text-[11px] font-black uppercase tracking-widest text-red-500">
                                {t('Zona Berbahaya', 'Danger Zone')}
                            </span>
                        </div>
                        <DeleteUserForm />
                    </div>
                </div>
            </div>
        </div>
    );
}

Edit.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
