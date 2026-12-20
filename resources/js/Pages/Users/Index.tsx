import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { Head, useForm, usePage, router } from '@inertiajs/react';
import { useState, useMemo, ReactNode } from 'react';
import {
 Users,
 Plus,
 Trash2,
 Edit3,
 ShieldCheck,
 X,
 UserPlus,
 Loader2,
 Clock,
 Mail,
 Phone,
 Lock,
 Zap,
 CheckCircle2,
 AtSign,
 Crown,
 Search,
 Copy,
 Check,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import Swal from 'sweetalert2';
import { useLang } from '@/lib/i18n';

function cn(...inputs: ClassValue[]) {
 return twMerge(clsx(inputs));
}

interface UserStats {
 total_users: number;
 active_users: number;
 total_requests: number;
 total_success: number;
 total_otps: number;
 today_requests?: number;
 today_success?: number;
 today_otps?: number;
}

export default function Index({ users, stats }: { users: any[]; stats?: UserStats }) {
 const { t } = useLang();
 const pageProps = usePage().props as any;
 const siteLinks = pageProps?.site_links || {
  community_url: 'https://t.me/+dKKBQ4CTVvRlNjA1',
  admin_username: 'V3rGGG',
  admin_handle: '@V3rGGG',
  admin_url: 'https://t.me/V3rGGG',
 };
 const [showModal, setShowModal] = useState(false);
 const [editingUser, setEditingUser] = useState<any>(null);
 const [userSearch, setUserSearch] = useState('');
 const [createdCreds, setCreatedCreds] = useState<{
  name: string;
  username: string;
  email: string;
  password: string;
  role: string;
  duration: string;
  agent_name: string;
 } | null>(null);
 const [copiedCreds, setCopiedCreds] = useState(false);

 const filteredUsers = useMemo(() => {
  const q = userSearch.trim().toLowerCase();
  if (!q) return users;
  const qNoAt = q.replace(/^@/, '');
  return users.filter((u) => {
   const name = String(u.name || '').toLowerCase();
   const uname = String(u.username || '').toLowerCase();
   const email = String(u.email || '').toLowerCase();
   const phone = String(u.phone_number || '').toLowerCase();
   const agent = String(u.agent_name || '').toLowerCase();
   const role = u.is_admin ? 'admin' : u.role === 'vvip' ? 'vvip' : 'user';
   const banTag = u.is_banned ? 'banned' : '';
   return (
    name.includes(q) ||
    uname.includes(qNoAt) ||
    email.includes(q) ||
    phone.includes(q) ||
    agent.includes(q) ||
    role.includes(q) ||
    banTag.includes(q)
   );
  });
 }, [users, userSearch]);
 const [savingLinks, setSavingLinks] = useState(false);
 const [communityUrlInput, setCommunityUrlInput] = useState<string>(siteLinks.community_url || 'https://t.me/+dKKBQ4CTVvRlNjA1');
 const [adminUsernameInput, setAdminUsernameInput] = useState<string>(siteLinks.admin_handle || '@V3rGGG');

 const saveSiteLinks = (e: React.FormEvent) => {
  e.preventDefault();
  if (savingLinks) return;
  setSavingLinks(true);
  router.patch(
   route('site-links.update'),
   {
    community_url: communityUrlInput,
    admin_username: adminUsernameInput,
   },
   {
    preserveScroll: true,
    onSuccess: () => {
     Swal.fire({
      title: t('LINK TERSIMPAN', 'LINKS UPDATED'),
      text: t('Link Groupchat Community & Support Admin berhasil diperbarui.', 'Community Groupchat & Admin Support links updated.'),
      icon: 'success',
      background: '#0a0a0a',
      color: '#54cb00',
      confirmButtonText: 'OK',
      buttonsStyling: false,
      customClass: {
       popup: 'rounded-md border-2 border-[#54cb00ff] shadow-[0_0_40px_rgba(84,203,0,0.3)] backdrop-blur-xl',
       title: 'font-black tracking-tighter uppercase italic',
       confirmButton: 'px-8 py-3 bg-[#54cb00] text-white rounded-md font-black text-[10px] tracking-[0.2em] uppercase hover:bg-[#45a600] transition-all m-3',
       htmlContainer: 'text-[10px] font-bold uppercase tracking-widest text-neutral-400',
      },
     });
    },
    onFinish: () => setSavingLinks(false),
   }
  );
 };

 const { data, setData, post, patch, processing, errors, reset, clearErrors } = useForm({
 name: '',
 username: '',
 email: '',
 phone_number: '',
 agent_name: '',
 password: '',
 duration: '1month',
 ban_reason: '',
 role: 'user',
 total_otps: '' as string | number,
 total_success: '' as string | number,
 total_failed: '' as string | number,
 total_pending: '' as string | number,
 });

 const openCreateModal = () => {
 setEditingUser(null);
 reset();
 clearErrors();
 setShowModal(true);
 };

 const openEditModal = (user: any) => {
 setEditingUser(user);
 setData({
 name: user.name,
 username: user.username || '',
 email: user.email,
 phone_number: user.phone_number || '',
 agent_name: user.agent_name || '',
 password: '',
 duration: user.is_banned ? 'banned' : 'unchanged',
 ban_reason: user.ban_reason || '',
 role: user.role === 'vvip' ? 'vvip' : 'user',
 total_otps: Number(user.total_otps_count ?? 0),
 total_success: Number(user.total_success_count ?? 0),
 total_failed: Number(user.total_failed_count ?? 0),
 total_pending: Number(user.total_pending_count ?? 0),
 });
 clearErrors();
 setShowModal(true);
 };

 const submit = (e: React.FormEvent) => {
 e.preventDefault();
 if (editingUser) {
 patch(route('users.update', editingUser.id), {
 onSuccess: () => {
 setShowModal(false);
 Swal.fire({
 title: t('DATA DIPERBARUI', 'PROTOCOL UPDATED'),
 text: t('Kredensial akun pengguna berhasil diubah.', 'User credentials modified successfully.'),
 icon: 'success',
 background: '#0a0a0a',
 color: '#54cb00',
 confirmButtonText: t('MENGERTI', 'ACKNOWLEDGE'),
 buttonsStyling: false,
 customClass: {
 popup: 'rounded-md border-2 border-[#54cb00ff] shadow-[0_0_60px_rgba(84,203,0,0.4)] backdrop-blur-xl',
 title: 'font-black tracking-tighter uppercase italic',
 confirmButton: 'px-10 py-4 bg-[#54cb00] text-white rounded-md font-black text-[10px] tracking-[0.2em] uppercase hover:bg-[#45a600] transition-all m-4 shadow-[0_0_20px_rgba(84,203,0,0.3)]',
 htmlContainer: 'text-[10px] font-bold uppercase tracking-widest text-neutral-400'
 }
 });
 }
 });
 } else {
  const snapshot = {
   name: data.name,
   username: data.username,
   email: data.email,
   password: data.password,
   role: data.role,
   duration: data.duration,
   agent_name: data.agent_name,
  };
  post(route('users.store'), {
   onSuccess: () => {
    setShowModal(false);
    setCopiedCreds(false);
    setCreatedCreds(snapshot);
    reset();
   },
  });
 }
 };

 const deleteUser = (id: number) => {
 Swal.fire({
 title: t('HAPUS AKSES PENGGUNA?', 'TERMINATE ACCESS?'),
 text: t('Pengguna ini tidak akan lagi dapat mengakses V3RNET.', 'This user will lose all system privileges.'),
 icon: 'warning',
 showCancelButton: true,
 confirmButtonColor: '#54cb00',
 cancelButtonColor: '#ef4444',
 confirmButtonText: t('YA, HAPUS', 'YES, TERMINATE'),
 cancelButtonText: t('BATAL', 'CANCEL'),
 background: '#0a0a0a',
 color: '#fff',
 customClass: {
 popup: 'rounded-md border-2 border-red-500/50 shadow-[0_0_60px_rgba(239,68,68,0.2)] backdrop-blur-xl',
 title: 'font-black tracking-tighter uppercase italic',
 confirmButton: 'px-8 py-3 bg-red-600 text-white rounded-md font-black text-[10px] tracking-[0.2em] uppercase hover:bg-red-700 transition-all m-2',
 cancelButton: 'px-8 py-3 bg-neutral-800 text-white rounded-md font-black text-[10px] tracking-[0.2em] uppercase hover:bg-neutral-700 transition-all m-2'
 },
 buttonsStyling: false
 }).then((result) => {
 if (result.isConfirmed) {
 router.delete(route('users.destroy', id));
 }
 });
 };

 return (
  <>
   <Head title={t('Kelola Pengguna', 'User Management')} />
   <div className="mb-6 sm:mb-8">
    <h2 className="text-2xl font-bold dark:text-white tracking-tight uppercase italic">{t('Panel Pengelola Pengguna', 'User Management Panel')}</h2>
   </div>

 {stats && (
 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-4 mb-6 sm:mb-8">
 <div className="p-4 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-lime-500/40 transition-all min-w-0">
 <div className="flex items-center justify-between mb-3">
 <div className="w-10 h-10 rounded-md bg-lime-500/10 border border-lime-500/20 flex items-center justify-center text-lime-500">
 <Users size={20} />
 </div>
 <span className="px-2.5 py-1 rounded-full bg-lime-500/10 text-lime-500 text-[10px] font-black uppercase tracking-wider">
 {stats.active_users} {t('Aktif', 'Active')}
 </span>
 </div>
 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1">
 {t('Total User Website', 'Total Website Users')}
 </p>
 <p className="text-3xl font-black italic tracking-tighter dark:text-white">
 {stats.total_users.toLocaleString()}
 </p>
 </div>

 <div className="p-4 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-cyan-500/40 transition-all min-w-0">
 <div className="flex items-center justify-between mb-3">
 <div className="w-10 h-10 rounded-md bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
 <Zap size={20} />
 </div>
 <span className="px-2.5 py-1 rounded-full bg-cyan-500/10 text-cyan-400 text-[10px] font-black uppercase tracking-wider">
 {t('Tercatat Permanen', 'Recorded DB')}
 </span>
 </div>
 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1">
 {t('Total Request Nomor / OTP User', 'Total User OTP Requests')}
 </p>
 <p className="text-3xl font-black italic tracking-tighter dark:text-white">
 {stats.total_requests.toLocaleString()}
 </p>
 </div>

 <div className="p-4 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-emerald-500/40 transition-all min-w-0">
 <div className="flex items-center justify-between mb-3">
 <div className="w-10 h-10 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
 <CheckCircle2 size={20} />
 </div>
 <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-black uppercase tracking-wider">
 {stats.total_requests > 0 ? Math.round((stats.total_success / stats.total_requests) * 100) : 0}% Rate • {stats.total_otps} OTP
 </span>
 </div>
 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1">
 {t('Total Success User Website', 'Total User Success')}
 </p>
 <p className="text-3xl font-black italic tracking-tighter text-emerald-400">
 {stats.total_success.toLocaleString()}
 </p>
 </div>

 <div className="p-4 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-amber-500/40 transition-all min-w-0">
 <div className="flex items-center justify-between mb-3">
 <div className="w-10 h-10 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
 <Clock size={20} />
 </div>
 <span className="px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-400 text-[10px] font-black uppercase tracking-wider">
 {t('Hari Ini (WIB)', 'Today (WIB)')}
 </span>
 </div>
 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1">
 {t('Total Request Hari Ini', 'Today Requests')}
 </p>
 <p className="text-3xl font-black italic tracking-tighter text-amber-400">
 {(stats.today_requests ?? 0).toLocaleString()}
 </p>
 </div>

 <div className="p-4 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-lime-500/40 transition-all min-w-0">
 <div className="flex items-center justify-between mb-3">
 <div className="w-10 h-10 rounded-md bg-lime-500/10 border border-lime-500/20 flex items-center justify-center text-lime-500">
 <CheckCircle2 size={20} />
 </div>
 <span className="px-2.5 py-1 rounded-full bg-lime-500/10 text-lime-500 text-[10px] font-black uppercase tracking-wider">
 {(stats.today_requests ?? 0) > 0 ? Math.round(((stats.today_success ?? 0) / (stats.today_requests ?? 1)) * 100) : 0}% • {stats.today_otps ?? 0} OTP
 </span>
 </div>
 <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1">
 {t('OTP Success Hari Ini', 'Today OTP Success')}
 </p>
 <p className="text-3xl font-black italic tracking-tighter text-lime-500">
 {(stats.today_success ?? 0).toLocaleString()}
 </p>
 </div>
 </div>
 )}

 <div className="mb-6 sm:mb-8 p-4 sm:p-5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
  <form onSubmit={saveSiteLinks} className="flex flex-col lg:flex-row lg:items-end gap-3.5">
   <div className="flex-1 min-w-0">
    <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
     {t('Link Groupchat Community (Telegram)', 'Community Groupchat URL (Telegram)')}
    </label>
    <input
     type="text"
     value={communityUrlInput}
     onChange={(e) => setCommunityUrlInput(e.target.value)}
     placeholder="https://t.me/+dKKBQ4CTVvRlNjA1"
     className="w-full px-3.5 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-mono font-bold text-neutral-900 dark:text-white focus:ring-2 focus:ring-lime-500 outline-none"
     required
    />
   </div>
   <div className="flex-1 min-w-0">
    <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-1.5">
     {t('Username / Link Support Admin (Telegram)', 'Support Admin Username / URL (Telegram)')}
    </label>
    <input
     type="text"
     value={adminUsernameInput}
     onChange={(e) => setAdminUsernameInput(e.target.value)}
     placeholder="@V3rGGG"
     className="w-full px-3.5 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-mono font-bold text-neutral-900 dark:text-white focus:ring-2 focus:ring-lime-500 outline-none"
     required
    />
   </div>
   <button
    type="submit"
    disabled={savingLinks}
    className="px-5 py-2.5 bg-lime-500 hover:bg-lime-400 text-neutral-950 rounded-md font-black text-[10px] tracking-[0.18em] uppercase transition-all flex items-center justify-center gap-2 disabled:opacity-60 flex-shrink-0"
   >
    {savingLinks ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
    {t('Simpan Link Telegram', 'Save Telegram Links')}
   </button>
  </form>
 </div>

 <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-8">
 <div className="flex items-center gap-4">
 <div className="w-12 h-12 rounded-md bg-lime-500/10 flex items-center justify-center border border-lime-500/20 flex-shrink-0">
 <Users className="text-lime-600 w-6 h-6" />
 </div>
 <div>
 <h3 className="font-black dark:text-white uppercase tracking-tighter text-lg leading-none">{t('Kontrol Pengguna', 'User Control')}</h3>
 <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest mt-1">{t('Kelola pengguna yang aktif', 'Manage active users')}</p>
 </div>
 </div>

 <button
 onClick={openCreateModal}
 className="w-full sm:w-auto px-6 py-4 bg-lime-600 text-white rounded-md font-black text-[10px] tracking-[0.2em] uppercase hover:bg-lime-700 hover:scale-105 active:scale-95 transition-all shadow-xl shadow-lime-600/20 flex items-center justify-center gap-3"
 >
 <UserPlus size={16} />
 {t('Tambah Pengguna Baru', 'Add New User')}
 </button>
 </div>

 <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
  <div className="relative flex-1 max-w-md">
   <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
   <input
    type="text"
    value={userSearch}
    onChange={(e) => setUserSearch(e.target.value)}
    placeholder={t('Cari nama, @username, email, nomor, role...', 'Search name, @username, email, phone, role...')}
    className="w-full pl-9 pr-9 py-2.5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-bold text-neutral-900 dark:text-white focus:ring-2 focus:ring-lime-500 outline-none"
   />
   {userSearch && (
    <button
     type="button"
     onClick={() => setUserSearch('')}
     className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
     aria-label={t('Bersihkan pencarian', 'Clear search')}
    >
     <X size={14} />
    </button>
   )}
  </div>
  <div className="text-[10px] font-black uppercase tracking-widest text-neutral-500">
   {t(`Menampilkan ${filteredUsers.length} dari ${users.length} akun`, `Showing ${filteredUsers.length} of ${users.length} accounts`)}
  </div>
 </div>

 <div className="bg-white dark:bg-neutral-900 rounded-md border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden w-full max-w-full min-w-0">
 {/* Mobile & Tablet/Small-Laptop Card Grid (Zero Horizontal Clipping) */}
 <div className="xl:hidden grid grid-cols-1 md:grid-cols-2 gap-3 p-3">
 {filteredUsers.map((user) => {
 const reqCount = Number(user.total_requests_count ?? 0);
 const okCount = Number(user.total_success_count ?? 0);
 const failCount = Number(user.total_failed_count ?? 0);
 const otpCount = Number(user.total_otps_count ?? 0);
 const hitRate = reqCount > 0 ? Math.round((okCount / reqCount) * 100) : 0;
 const isBanned = Boolean(user.is_banned);
 const isExpired = !isBanned && Boolean(user.expired_at && new Date(user.expired_at).getTime() < Date.now());
 const daysLeft = user.expired_at
 ? Math.ceil((new Date(user.expired_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
 : null;
 const initials = (user.name || 'U')
 .split(' ')
 .filter(Boolean)
 .slice(0, 2)
 .map((p: string) => p[0]?.toUpperCase() ?? '')
 .join('');
 const lastActive = user.numbers_max_requested_at
 ? new Date(user.numbers_max_requested_at).toLocaleString('id-ID', {
 day: '2-digit',
 month: 'short',
 hour: '2-digit',
 minute: '2-digit',
 })
 : null;

 return (
 <div key={`m-${user.id}`} className="rounded-md border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-950/50 p-3 space-y-2.5 min-w-0 flex flex-col justify-between">
 <div className="flex items-start justify-between gap-2 min-w-0">
 <div className="flex items-center gap-2.5 min-w-0 flex-1">
 <div className="w-9 h-9 rounded-lg bg-lime-600/10 flex items-center justify-center text-lime-600 border border-lime-600/20 overflow-hidden flex-shrink-0 font-black text-[11px]">
 {user.avatar_url ? (
 <img src={user.avatar_url} alt={user.name} className="w-full h-full object-cover" />
 ) : (
 <span>{initials || <Users size={15} />}</span>
 )}
 </div>
 <div className="min-w-0 flex-1">
 <div className="flex items-center gap-1.5 flex-wrap min-w-0">
 <span className="font-black text-xs dark:text-white uppercase truncate max-w-[140px]">
 {user.name}
 </span>
 {user.is_admin ? (
 <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-lime-500/15 border border-lime-500/40 text-lime-500 text-[9px] font-black uppercase">
 <ShieldCheck size={9} />
 ADMIN
 </span>
 ) : user.role === 'vvip' ? (
 <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/50 text-amber-400 text-[9px] font-black uppercase">
 <Crown size={9} />
 VVIP
 </span>
 ) : (
 <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 text-[9px] font-black uppercase">
 USER
 </span>
 )}
 {user.username && (
 <span className="px-1.5 py-0.5 rounded bg-lime-500/15 border border-lime-500/30 text-lime-500 text-[9px] font-mono font-black lowercase truncate max-w-[110px]">
 @{user.username}
 </span>
 )}
 {user.agent_name && (
 <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-500 dark:text-cyan-400 text-[9px] font-black uppercase truncate max-w-[110px]">
 AGEN: {user.agent_name}
 </span>
 )}
 </div>
 <div className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
 {user.email}
 </div>
 </div>
 </div>

 <div className="flex items-center gap-1.5 flex-shrink-0">
 <button
 type="button"
 onClick={() => openEditModal(user)}
 className="p-1.5 bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 rounded hover:bg-lime-600 hover:text-white transition-all border border-neutral-200 dark:border-neutral-700"
 >
 <Edit3 size={13} />
 </button>
 <button
 type="button"
 onClick={() => deleteUser(user.id)}
 className="p-1.5 bg-neutral-100 dark:bg-neutral-800 text-red-500 rounded hover:bg-red-500 hover:text-white transition-all border border-neutral-200 dark:border-neutral-700"
 >
 <Trash2 size={13} />
 </button>
 </div>
 </div>

 <div className="flex flex-wrap items-center justify-between gap-1.5 text-[9px] font-bold">
 <div className="flex items-center gap-1.5">
 <span
 className={`px-1.5 py-0.5 rounded font-black uppercase ${
 isBanned
 ? 'bg-red-600 text-white border border-red-500'
 : isExpired
 ? 'bg-red-500/15 text-red-500 border border-red-500/30'
 : 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
 }`}
 >
 {isBanned ? 'BANNED' : isExpired ? t('Kedaluwarsa', 'Expired') : t('Aktif', 'Active')}
 </span>
 <span className="font-mono text-neutral-400">{user.phone_number || 'NO NUMBER'}</span>
 </div>

 <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700">
 <Clock size={10} className={isExpired ? 'text-red-500' : 'text-lime-600'} />
 <span className="font-mono text-neutral-700 dark:text-neutral-300">
 {user.expired_at ? new Date(user.expired_at).toLocaleDateString('id-ID') : t('SEUMUR HIDUP', 'LIFETIME')}
 </span>
 {daysLeft !== null && (
 <span className={`font-mono ${daysLeft <= 0 ? 'text-red-400' : daysLeft <= 7 ? 'text-amber-400' : 'text-neutral-400'}`}>
 ({daysLeft <= 0 ? t('Exp', 'Exp') : `${daysLeft}d`})
 </span>
 )}
 </div>
 </div>

 <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-neutral-100 dark:border-neutral-800/80">
 <div className="flex flex-wrap items-center gap-1">
 <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[9px] font-mono font-black">
 Req:{reqCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[9px] font-mono font-black">
 Ok:{okCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 text-[9px] font-mono font-black">
 Fail:{failCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 text-[9px] font-mono font-black">
 OTP:{otpCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-lime-500/10 text-lime-500 text-[9px] font-mono font-black">
 {hitRate}%
 </span>
 </div>
 <span className="text-[9px] font-mono text-neutral-400">
 {lastActive || t('Belum request', 'No requests')}
 </span>
 </div>
 </div>
 );
 })}
 </div>

 {/* Desktop Compact Table (Fits cleanly without horizontal clipping) */}
 <div className="hidden xl:block overflow-x-auto">
 <table className="w-full text-left border-collapse">
 <thead>
 <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950/50">
 <th className="px-3.5 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">{t('Operator / Akun', 'Operator / Account')}</th>
 <th className="px-3 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">{t('Email & Status', 'Email & Status')}</th>
 <th className="px-3 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">{t('Telemetri OTP', 'OTP Telemetry')}</th>
 <th className="px-3 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-center">{t('Masa Berlaku', 'Expires At')}</th>
 <th className="px-3.5 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">{t('Aksi', 'Actions')}</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
 {filteredUsers.map((user) => {
 const reqCount = Number(user.total_requests_count ?? 0);
 const okCount = Number(user.total_success_count ?? 0);
 const failCount = Number(user.total_failed_count ?? 0);
 const otpCount = Number(user.total_otps_count ?? 0);
 const hitRate = reqCount > 0 ? Math.round((okCount / reqCount) * 100) : 0;
 const isBanned = Boolean(user.is_banned);
 const isExpired = !isBanned && Boolean(user.expired_at && new Date(user.expired_at).getTime() < Date.now());
 const daysLeft = user.expired_at
 ? Math.ceil((new Date(user.expired_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
 : null;
 const initials = (user.name || 'U')
 .split(' ')
 .filter(Boolean)
 .slice(0, 2)
 .map((p: string) => p[0]?.toUpperCase() ?? '')
 .join('');
 const lastActive = user.numbers_max_requested_at
 ? new Date(user.numbers_max_requested_at).toLocaleString('id-ID', {
 day: '2-digit',
 month: 'short',
 hour: '2-digit',
 minute: '2-digit',
 })
 : null;

 return (
 <tr key={user.id} className="group hover:bg-neutral-50 dark:hover:bg-neutral-800/30 transition-colors">
 <td className="px-3.5 py-2.5 max-w-[230px]">
 <div className="flex items-center gap-2.5 min-w-0">
 <div className="w-8 h-8 rounded-md bg-lime-600/10 flex items-center justify-center text-lime-600 border border-lime-600/20 overflow-hidden flex-shrink-0 font-black text-[10px]">
 {user.avatar_url ? (
 <img src={user.avatar_url} alt={user.name} className="w-full h-full object-cover" />
 ) : (
 <span>{initials || <Users size={14} />}</span>
 )}
 </div>
 <div className="min-w-0 flex-1">
 <div className="flex items-center gap-1 flex-wrap min-w-0">
 <span className="font-black text-xs dark:text-white uppercase truncate max-w-[115px] xl:max-w-[150px]" title={user.name}>
 {user.name}
 </span>
 {user.is_admin ? (
 <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-lime-500/15 border border-lime-500/40 text-lime-500 text-[8px] font-black uppercase tracking-wider flex-shrink-0">
 <ShieldCheck size={9} />
 ADMIN
 </span>
 ) : user.role === 'vvip' ? (
 <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/50 text-amber-400 text-[8px] font-black uppercase tracking-wider flex-shrink-0">
 <Crown size={9} />
 VVIP
 </span>
 ) : (
 <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 text-[8px] font-black uppercase tracking-wider flex-shrink-0">
 USER
 </span>
 )}
 </div>
 <div className="flex items-center gap-1.5 text-[9px] text-neutral-500 font-bold mt-0.5 truncate">
 {user.username && (
 <span className="text-lime-500 font-mono font-black lowercase">@{user.username}</span>
 )}
 <span className="font-mono text-neutral-400 truncate">
 • {user.phone_number || 'NO #'}
 </span>
 {user.agent_name && (
 <span className="px-1.5 py-0.2 rounded bg-cyan-500/15 text-cyan-500 dark:text-cyan-400 text-[8px] font-black uppercase truncate max-w-[95px]">
 AGEN: {user.agent_name}
 </span>
 )}
 </div>
 </div>
 </div>
 </td>
 <td className="px-3 py-2.5 max-w-[185px]">
 <div className="text-[11px] font-bold text-neutral-700 dark:text-neutral-200 truncate" title={user.email}>
 {user.email}
 </div>
 <div className="flex items-center gap-1.5 mt-1">
 <span
 className={`inline-flex items-center px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider ${
 isBanned
 ? 'bg-red-600 text-white border border-red-500'
 : isExpired
 ? 'bg-red-500/15 text-red-500 border border-red-500/30'
 : 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
 }`}
 >
 {isBanned ? 'BANNED' : isExpired ? t('Kedaluwarsa', 'Expired') : t('Aktif', 'Active')}
 </span>
 {isBanned && user.ban_reason && (
 <span className="text-[9px] font-bold text-red-400 truncate max-w-[120px]" title={user.ban_reason}>
 • {user.ban_reason}
 </span>
 )}
 {user.created_at && (
 <span className="text-[9px] font-mono text-neutral-400 truncate">
 {new Date(user.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: '2-digit' })}
 </span>
 )}
 </div>
 </td>
 <td className="px-3 py-2.5">
 <div className="flex flex-wrap items-center gap-1">
 <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[9px] font-mono font-black whitespace-nowrap">
 Req:{reqCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[9px] font-mono font-black whitespace-nowrap">
 Ok:{okCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 text-[9px] font-mono font-black whitespace-nowrap">
 Fail:{failCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 text-[9px] font-mono font-black whitespace-nowrap">
 OTP:{otpCount}
 </span>
 <span className="px-1.5 py-0.5 rounded bg-lime-500/10 text-lime-500 text-[9px] font-mono font-black whitespace-nowrap">
 {hitRate}%
 </span>
 </div>
 <div className="text-[9px] font-mono text-neutral-400 mt-1 truncate max-w-[210px]">
 {lastActive
 ? `${t('Terakhir', 'Last')}: ${lastActive}`
 : t('Belum ada request', 'No requests yet')}
 </div>
 </td>
 <td className="px-3 py-2.5 text-center whitespace-nowrap">
 <div className="inline-flex flex-col items-center gap-0.5">
 <div className="inline-flex items-center gap-1 px-2 py-1 bg-neutral-100 dark:bg-neutral-800 rounded-full border border-neutral-200 dark:border-neutral-700">
 <Clock size={10} className={isExpired ? 'text-red-500' : 'text-lime-600'} />
 <span className="text-[9px] font-black text-neutral-700 dark:text-neutral-300 uppercase tracking-wider">
 {user.expired_at ? new Date(user.expired_at).toLocaleDateString('id-ID') : t('SEUMUR HIDUP', 'LIFETIME')}
 </span>
 </div>
 {daysLeft !== null && (
 <span className={`text-[8px] font-mono font-bold ${daysLeft <= 0 ? 'text-red-400' : daysLeft <= 7 ? 'text-amber-400' : 'text-neutral-400'}`}>
 {daysLeft <= 0
 ? t('Expired', 'Expired')
 : t(`${daysLeft} hari lagi`, `${daysLeft}d left`)}
 </span>
 )}
 </div>
 </td>
 <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
 <div className="flex items-center justify-end gap-1.5">
 <button
 onClick={() => openEditModal(user)}
 className="p-1.5 bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 rounded hover:bg-lime-600 hover:text-white transition-all border border-neutral-200 dark:border-neutral-700"
 >
 <Edit3 size={13} />
 </button>
 <button
 onClick={() => deleteUser(user.id)}
 className="p-1.5 bg-neutral-100 dark:bg-neutral-800 text-red-500 rounded hover:bg-red-500 hover:text-white transition-all border border-neutral-200 dark:border-neutral-700"
 >
 <Trash2 size={15} />
 </button>
 </div>
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>
 </div>

 {/* Modal */}
 <AnimatePresence>
 {showModal && (
 <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
 <motion.div
 initial={{ opacity: 0 }}
 animate={{ opacity: 1 }}
 exit={{ opacity: 0 }}
 onClick={() => setShowModal(false)}
 className="absolute inset-0 bg-neutral-950/90 backdrop-blur-md"
 />
 <motion.div
 initial={{ scale: 0.9, opacity: 0, y: 20 }}
 animate={{ scale: 1, opacity: 1, y: 0 }}
 exit={{ scale: 0.9, opacity: 0, y: 20 }}
 className="bg-white dark:bg-neutral-900 rounded-md p-6 sm:p-10 max-w-lg w-full max-h-[90dvh] overflow-y-auto shadow-3xl border border-neutral-200 dark:border-neutral-800 relative z-10"
 >
 <button onClick={() => setShowModal(false)} className="absolute top-5 right-5 sm:top-8 sm:right-8 p-2 text-neutral-400 hover:text-red-500 transition-colors">
 <X size={22} />
 </button>

 <div className="flex items-center gap-4 mb-7 sm:mb-10 pr-8">
 <div className="w-14 h-14 bg-lime-600/10 rounded-md flex items-center justify-center text-lime-600 border border-lime-600/20">
 <ShieldCheck size={28} />
 </div>
 <div>
 <h3 className="text-2xl font-black dark:text-white uppercase tracking-tighter leading-none italic">
 {editingUser ? t('Ubah Akun', 'Edit Account') : t('Buat Akun', 'Create Account')}
 </h3>
 <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest mt-1">{t('Pengaturan Akses', 'Access Configuration')}</p>
 </div>
 </div>

 <form onSubmit={submit} className="space-y-5 sm:space-y-6">
 {Object.keys(errors).length > 0 && (
  <div className="p-3.5 rounded-md bg-red-500/10 border border-red-500/40 text-red-400 text-xs font-bold space-y-1">
   <div className="text-[10px] font-black uppercase tracking-widest text-red-500">
    {t('Gagal Menyimpan — Periksa Input:', 'Validation Error — Check Fields:')}
   </div>
   {Object.values(errors).map((errMsg, i) => (
    <div key={i}>▸ {String(errMsg)}</div>
   ))}
  </div>
 )}
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
 <div className="space-y-2">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <Users size={12} className="text-lime-600" /> {t('Nama Lengkap', 'Full Name')}
 </label>
 <input
 type="text"
 className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md px-5 py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all dark:text-white font-bold"
 value={data.name}
 onChange={e => setData('name', e.target.value)}
 required
 />
 {errors.name && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.name}</p>}
 </div>
 <div className="space-y-2">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <Phone size={12} className="text-lime-600" /> WhatsApp
 </label>
 <input
 type="text"
 className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md px-5 py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all dark:text-white font-mono"
 placeholder="628xxx"
 value={data.phone_number}
 onChange={e => setData('phone_number', e.target.value)}
 />
 {errors.phone_number && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.phone_number}</p>}
 </div>
 </div>

 <div className="space-y-2">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <UserPlus size={12} className="text-lime-600" /> {t('Nama Agen (Opsional)', 'Agent Name (Optional)')}
 </label>
 <input
 type="text"
 className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md px-5 py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all dark:text-white font-bold"
 placeholder={t('Masukkan nama agen (opsional, kosongkan jika tidak ada)...', 'Enter agent name (optional, leave blank if none)...')}
 value={data.agent_name}
 onChange={e => setData('agent_name', e.target.value)}
 />
 {errors.agent_name && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.agent_name}</p>}
 </div>

 <div className="space-y-2">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <AtSign size={12} className="text-lime-600" /> {t('Username (Bisa dipakai untuk Login)', 'Username (Can be used to Sign In)')}
 </label>
 <input
 type="text"
 className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md px-5 py-4 text-sm font-mono focus:ring-2 focus:ring-lime-600 outline-none transition-all dark:text-white"
 placeholder={t('contoh: versaa01 (tanpa spasi)', 'e.g. versaa01 (no spaces)')}
 autoCapitalize="none"
 autoCorrect="off"
 value={data.username}
 onChange={e => setData('username', e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))}
 />
 {errors.username && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.username}</p>}
 </div>

 <div className="space-y-2">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <Mail size={12} className="text-lime-600" /> Gmail / Email
 </label>
 <input
 type="email"
 className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md px-5 py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all dark:text-white"
 value={data.email}
 onChange={e => setData('email', e.target.value)}
 required
 />
 {errors.email && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.email}</p>}
 </div>

 <div className="space-y-2">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <Lock size={12} className="text-lime-600" /> {t('Kata Sandi', 'Password')} {editingUser ? t('(Kosongkan jika tetap)', '(Leave blank to keep current)') : t('(Minimal 8 karakter)', '(Min 8 characters)')}
 </label>
 <input
 type="password"
 className="w-full bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-md px-5 py-4 text-sm focus:ring-2 focus:ring-lime-600 outline-none transition-all dark:text-white"
 value={data.password}
 onChange={e => setData('password', e.target.value)}
 required={!editingUser}
 />
 {errors.password && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.password}</p>}
 </div>

 <div className="space-y-2.5">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <Crown size={12} className="text-amber-500" /> {t('Role Akun (Status Tampilan)', 'Account Role')}
 </label>
 <div className="grid grid-cols-2 gap-3">
 <button
 type="button"
 onClick={() => setData('role', 'user')}
 className={cn(
 "p-3.5 rounded-md border text-left transition-all",
 data.role !== 'vvip'
 ? "bg-lime-500/15 border-lime-500 text-neutral-900 dark:text-white"
 : "bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500"
 )}
 >
 <div className="text-xs font-black uppercase tracking-wider">{t('User Biasa', 'Regular User')}</div>
 <div className="text-[9px] font-bold uppercase tracking-widest opacity-70 mt-0.5">{t('Role Member Standar', 'Standard Member Role')}</div>
 </button>
 <button
 type="button"
 onClick={() => setData('role', 'vvip')}
 className={cn(
 "p-3.5 rounded-md border text-left transition-all",
 data.role === 'vvip'
 ? "bg-amber-500/20 border-amber-400 text-amber-500 dark:text-amber-300 shadow-lg shadow-amber-500/15"
 : "bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-neutral-500"
 )}
 >
 <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider">
 <Crown size={12} className="text-amber-400" />
 VVIP
 </div>
 <div className="text-[9px] font-bold uppercase tracking-widest opacity-75 mt-0.5">{t('Badge Khusus VVIP', 'Exclusive VVIP Role')}</div>
 </button>
 </div>
 </div>

 <div className="space-y-4">
 <label className="flex items-center gap-2 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
 <Clock size={12} className="text-lime-600" /> {t('Durasi Masa Aktif', 'Validity Duration')}
 </label>
 
 <div className="grid grid-cols-2 gap-3">
 {[
 { id: '7days', label: t('7 Hari', '7 Days'), desc: t('Paket Dasar', 'Standard Plan'), span: false },
 { id: '1month', label: t('1 Bulan', '1 Month'), desc: t('Paket Populer', 'Popular Plan'), span: false },
 { id: '3months', label: t('3 Bulan', '3 Months'), desc: t('Paket Pro', 'Pro Plan'), span: false },
 { id: '1year', label: t('1 Tahun', '1 Year'), desc: t('Paket Penuh', 'Full Access'), span: false },
 { id: 'permanent', label: t('Permanen', 'Permanent'), desc: t('Tanpa Batas Waktu', 'Lifetime Access'), span: true },
 ].map((opt) => (
 <div
 key={opt.id}
 onClick={() => setData('duration', opt.id)}
 className={cn(
 "cursor-pointer p-4 rounded-md border transition-all duration-300 relative overflow-hidden group",
 opt.span && "col-span-2",
 data.duration === opt.id 
 ? "bg-lime-600 text-white border-lime-600 shadow-lg shadow-lime-600/20" 
 : "bg-neutral-50 dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 hover:border-lime-500/30 text-neutral-600 dark:text-neutral-400"
 )}
 >
 <div className={cn(
 "text-xs font-black uppercase tracking-tighter mb-1",
 data.duration === opt.id ? "text-white" : "text-neutral-900 dark:text-white"
 )}>
 {opt.label}
 </div>
 <div className={cn(
 "text-[8px] font-bold uppercase tracking-widest opacity-60",
 data.duration === opt.id ? "text-lime-100" : "text-neutral-500"
 )}>
 {opt.desc}
 </div>
 {data.duration === opt.id && (
 <motion.div 
 layoutId="activeGlow"
 className="absolute inset-0 bg-white/10" 
 />
 )}
 </div>
 ))}
 
 {editingUser && (
 <>
 <div
 onClick={() => setData('duration', 'banned')}
 className={cn(
 "col-span-full cursor-pointer p-3.5 rounded-md border transition-all duration-300 flex items-center justify-between gap-2",
 data.duration === 'banned'
 ? "bg-red-600 text-white border-red-500 shadow-lg shadow-red-600/25"
 : "bg-red-500/10 border-red-500/30 text-red-400 hover:bg-red-500/15"
 )}
 >
 <div>
 <div className="text-xs font-black uppercase tracking-tighter">
 {t('BANNED AKUN', 'BAN ACCOUNT')}
 </div>
 <div className="text-[8px] font-bold uppercase tracking-widest opacity-80">
 {t('Blokir akses pengguna (database tetap tersimpan)', 'Block user access (database preserved)')}
 </div>
 </div>
 <span className="px-2 py-0.5 rounded bg-black/20 text-[9px] font-black uppercase">
 BANNED
 </span>
 </div>

 {data.duration === 'banned' && (
 <div className="col-span-full space-y-1.5 pt-1">
 <label className="block text-[10px] font-black text-red-400 uppercase tracking-widest ml-1">
 {t('Alasan Banned (ditampilkan ke pengguna)', 'Ban Reason (shown to user)')}
 </label>
 <input
 type="text"
 value={data.ban_reason}
 onChange={(e) => setData('ban_reason', e.target.value)}
 placeholder={t('Contoh: Melanggar aturan / Spam / Abuse sistem...', 'Example: Rule violation / Spam / System abuse...')}
 className="w-full px-3.5 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border border-red-500/40 text-xs font-bold text-neutral-900 dark:text-white focus:outline-none focus:border-red-500"
 />
 {errors.ban_reason && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.ban_reason}</p>}
 </div>
 )}

 <div
 onClick={() => setData('duration', 'unchanged')}
 className={cn(
 "col-span-full cursor-pointer p-3 rounded-md border text-center transition-all duration-300 font-black text-[9px] uppercase tracking-widest mt-1",
 data.duration === 'unchanged'
 ? "bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 border-neutral-900 dark:border-white"
 : "bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-500"
 )}
 >
 {t('PERTAHANKAN MASA AKTIF SAAT INI', 'KEEP CURRENT EXPIRY')}
 </div>
 </>
 )}
 </div>
 {errors.duration && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.duration}</p>}
 </div>

 {editingUser && (() => {
  const numSuccess = Math.max(0, Number(data.total_success || 0));
  const numFailed = Math.max(0, Number(data.total_failed || 0));
  const numPending = Math.max(0, Number(data.total_pending || 0));
  const numOtps = Math.max(0, Number(data.total_otps || 0));
  const totalReq = numSuccess + numFailed + numPending;
  const estHitRate = totalReq > 0
   ? Math.min(999.9, (numOtps / totalReq) * 100).toFixed(1)
   : (numOtps > 0 ? '100.0' : '0.0');

  return (
   <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/70 p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-neutral-500">
      <Zap size={12} className="text-lime-500" />
      {t('Telemetri OTP & Leaderboard', 'OTP & Leaderboard Telemetry')}
     </div>
     <div className="flex items-center gap-1.5 font-mono text-[10px] font-black">
      <span className="px-2 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">
       Req: {totalReq.toLocaleString()}
      </span>
      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
       Hit Rate: {estHitRate}%
      </span>
     </div>
    </div>

    <div className="grid grid-cols-2 gap-3">
     <div className="space-y-1">
      <label className="block text-[9px] font-black uppercase tracking-widest text-lime-500">
       {t('OTP Masuk (Leaderboard)', 'OTP Hits (Leaderboard)')}
      </label>
      <input
       type="number"
       min={0}
       max={5000}
       value={data.total_otps}
       onChange={e => setData('total_otps', e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0))}
       className="w-full bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md px-3.5 py-2.5 text-sm font-mono font-bold focus:ring-2 focus:ring-lime-600 outline-none dark:text-white"
      />
      {errors.total_otps && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.total_otps}</p>}
     </div>

     <div className="space-y-1">
      <label className="block text-[9px] font-black uppercase tracking-widest text-emerald-400">
       {t('Nomor Success', 'Success Numbers')}
      </label>
      <input
       type="number"
       min={0}
       max={5000}
       value={data.total_success}
       onChange={e => setData('total_success', e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0))}
       className="w-full bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md px-3.5 py-2.5 text-sm font-mono font-bold focus:ring-2 focus:ring-emerald-500 outline-none dark:text-white"
      />
      {errors.total_success && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.total_success}</p>}
     </div>

     <div className="space-y-1">
      <label className="block text-[9px] font-black uppercase tracking-widest text-red-400">
       {t('Nomor Failed', 'Failed Numbers')}
      </label>
      <input
       type="number"
       min={0}
       max={5000}
       value={data.total_failed}
       onChange={e => setData('total_failed', e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0))}
       className="w-full bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md px-3.5 py-2.5 text-sm font-mono font-bold focus:ring-2 focus:ring-red-500 outline-none dark:text-white"
      />
      {errors.total_failed && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.total_failed}</p>}
     </div>

     <div className="space-y-1">
      <label className="block text-[9px] font-black uppercase tracking-widest text-amber-400">
       {t('Nomor Pending', 'Pending Numbers')}
      </label>
      <input
       type="number"
       min={0}
       max={5000}
       value={data.total_pending}
       onChange={e => setData('total_pending', e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0))}
       className="w-full bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-md px-3.5 py-2.5 text-sm font-mono font-bold focus:ring-2 focus:ring-amber-500 outline-none dark:text-white"
      />
      {errors.total_pending && <p className="text-red-500 text-[10px] font-bold italic">{'>'} {errors.total_pending}</p>}
     </div>
    </div>

    <p className="text-[10px] text-neutral-500 leading-relaxed">
     {t(
      'Perubahan angka langsung memperbarui statistik di panel & peringkat Leaderboard tanpa mengotori kotak masuk Get Number user.',
      'Updating these counters immediately adjusts Users stats & Leaderboard ranking without cluttering the user\'s live Get Number inbox.'
     )}
    </p>
   </div>
  );
 })()}

 <button
 disabled={processing}
 className="w-full py-5 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-md font-black text-xs tracking-[0.3em] transition-all hover:scale-[1.02] active:scale-95 shadow-xl flex items-center justify-center gap-3 uppercase mt-4"
 >
 {processing ? <Loader2 className="w-5 h-5 animate-spin" /> : (editingUser ? t('SIMPAN PERUBAHAN', 'SAVE CHANGES') : t('BUAT AKUN PENGGUNA', 'CREATE USER'))}
 </button>
 </form>
 </motion.div>
 </div>
 )}
   </AnimatePresence>

   {createdCreds && (() => {
    const durationLabelMap: Record<string, string> = {
     '7days': t('7 Hari', '7 Days'),
     '1month': t('1 Bulan', '1 Month'),
     '3months': t('3 Bulan', '3 Months'),
     '1year': t('1 Tahun', '1 Year'),
     permanent: t('Permanen', 'Permanent'),
    };
    const durLabel = durationLabelMap[createdCreds.duration] || createdCreds.duration;
    const roleLabel = createdCreds.role === 'vvip' ? 'VVIP' : 'USER';
    const agentLabel = createdCreds.agent_name && createdCreds.agent_name.trim() !== ''
     ? createdCreds.agent_name.trim()
     : t('Kosong', 'Kosong');
    const loginUrl = typeof window !== 'undefined' ? `${window.location.origin}/login` : 'https://v3rs.asia/login';
    const copyText = [
     `Nama       : ${createdCreds.name}`,
     `Username   : ${createdCreds.username ? `@${createdCreds.username}` : '-'}`,
     `Email      : ${createdCreds.email}`,
     `Password   : ${createdCreds.password}`,
     `Role       : ${roleLabel}`,
     `Masa Aktif : ${durLabel}`,
     `Agen       : ${agentLabel}`,
     `Login      : ${loginUrl}`,
    ].join('\n');

    const handleCopyCreds = () => {
     navigator.clipboard?.writeText(copyText);
     setCopiedCreds(true);
     setTimeout(() => setCopiedCreds(false), 2000);
    };

    return (
     <div
      className="fixed inset-0 z-[1010] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
      onClick={() => setCreatedCreds(null)}
     >
      <div
       onClick={(e) => e.stopPropagation()}
       className="w-full max-w-md rounded-xl bg-white dark:bg-neutral-900 border-2 border-lime-500/70 shadow-2xl shadow-lime-500/20 p-6 space-y-4"
      >
       <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
         <div className="w-9 h-9 rounded-lg bg-lime-500/15 border border-lime-500/40 flex items-center justify-center text-lime-500">
          <CheckCircle2 size={18} />
         </div>
         <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-neutral-900 dark:text-white">
           {t('AKSES AKUN DIBUAT', 'ACCOUNT CREATED')}
          </h3>
          <p className="text-[10px] font-bold uppercase tracking-widest text-lime-500">
           {t('Siap disalin & dikirim ke pengguna', 'Ready to copy & send to user')}
          </p>
         </div>
        </div>
        <button
         type="button"
         onClick={() => setCreatedCreds(null)}
         className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
        >
         <X size={16} />
        </button>
       </div>

       <pre className="p-4 rounded-lg bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-xs font-mono font-bold text-neutral-900 dark:text-lime-300 whitespace-pre-wrap break-all select-all leading-relaxed">
{copyText}
       </pre>

       <div className="flex items-center gap-2.5 pt-1">
        <button
         type="button"
         onClick={handleCopyCreds}
         className="flex-1 py-3 px-4 rounded-lg bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-lg shadow-lime-500/20"
        >
         {copiedCreds ? <Check size={15} /> : <Copy size={15} />}
         {copiedCreds ? t('Tersalin!', 'Copied!') : t('Salin Teks', 'Copy Text')}
        </button>
        <button
         type="button"
         onClick={() => setCreatedCreds(null)}
         className="py-3 px-4 rounded-lg bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-black uppercase tracking-wider transition-all"
        >
         {t('Tutup', 'Close')}
        </button>
       </div>
      </div>
     </div>
    );
   })()}
  </>
 );
}

Index.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
