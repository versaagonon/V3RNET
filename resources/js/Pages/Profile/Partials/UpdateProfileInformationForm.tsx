import InputError from '@/Components/InputError';
import InputLabel from '@/Components/InputLabel';
import PrimaryButton from '@/Components/PrimaryButton';
import TextInput from '@/Components/TextInput';
import { Transition } from '@headlessui/react';
import { Link, router, useForm, usePage } from '@inertiajs/react';
import axios from 'axios';
import { FormEventHandler, useEffect, useState } from 'react';
import { useLang } from '@/lib/i18n';
import {
    DEFAULT_USER_TIMEZONE,
    TIMEZONE_OPTIONS,
    formatLiveClockInTz,
    getStoredClientTimezone,
    resolveTimezoneMeta,
    setStoredClientTimezone,
} from '@/lib/timezone';
import { Check, Globe } from 'lucide-react';

export default function UpdateProfileInformation({
    mustVerifyEmail,
    status,
    className = '',
}: {
    mustVerifyEmail: boolean;
    status?: string;
    className?: string;
}) {
    const user = usePage().props.auth.user;
    const { t } = useLang();

    const initialTz = getStoredClientTimezone(user.timezone || DEFAULT_USER_TIMEZONE);

    const { data, setData, patch, errors, processing, recentlySuccessful } =
        useForm({
            name: user.name,
            username: user.username || '',
            email: user.email,
            timezone: initialTz,
        });

    const [tzAutoSaved, setTzAutoSaved] = useState<boolean>(false);
    const [clockPreview, setClockPreview] = useState<string>(() =>
        formatLiveClockInTz(initialTz, true)
    );

    const applyTimezoneInstant = (nextTz: string) => {
        setData('timezone', nextTz);
        setStoredClientTimezone(nextTz);
        try {
            (router as unknown as { flushAll?: () => void }).flushAll?.();
        } catch {}
        axios
            .patch(route('profile.timezone.update'), { timezone: nextTz })
            .then(() => {
                setTzAutoSaved(true);
                window.setTimeout(() => setTzAutoSaved(false), 2200);
            })
            .catch(() => {});
    };

    useEffect(() => {
        setClockPreview(formatLiveClockInTz(data.timezone, true));
        const timer = window.setInterval(() => {
            setClockPreview(formatLiveClockInTz(data.timezone, true));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [data.timezone]);

    const activeTzMeta = resolveTimezoneMeta(data.timezone);
    const quickTimezones = [
        { tz: 'Asia/Jakarta', id: 'WIB (UTC+7)', en: 'WIB (UTC+7)', zh: '印尼西部 WIB' },
        { tz: 'Asia/Shanghai', id: 'China (UTC+8)', en: 'China (UTC+8)', zh: '中国时间 (北京)' },
        { tz: 'Asia/Tehran', id: 'Iran (UTC+3:30)', en: 'Iran (UTC+3:30)', zh: '伊朗时间 (德黑兰)' },
        { tz: 'America/New_York', id: 'America NY (UTC-5)', en: 'America NY (UTC-5)', zh: '美国东部 (纽约)' },
        { tz: 'America/Los_Angeles', id: 'America LA (UTC-8)', en: 'America LA (UTC-8)', zh: '美国西部 (洛杉矶)' },
        { tz: 'Asia/Riyadh', id: 'Saudi (UTC+3)', en: 'Saudi (UTC+3)', zh: '沙特时间 (利雅得)' },
        { tz: 'Europe/Moscow', id: 'Moscow (UTC+3)', en: 'Moscow (UTC+3)', zh: '莫斯科时间' },
        { tz: 'UTC', id: 'UTC', en: 'UTC', zh: '世界时间 UTC' },
    ];

    const submit: FormEventHandler = (e) => {
        e.preventDefault();
        setStoredClientTimezone(data.timezone);
        try {
            (router as unknown as { flushAll?: () => void }).flushAll?.();
        } catch {}
        patch(route('profile.update'));
    };

    return (
        <section className={className}>
            <header>
                <h2 className="text-base font-black uppercase tracking-tight text-neutral-900 dark:text-white">
                    {t('Informasi Profil', 'Profile Information')}
                </h2>

                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    {t('Perbarui nama tampilan dan alamat email akun Anda.', "Update your account's profile information and email address.")}
                </p>
            </header>

            <form onSubmit={submit} className="mt-6 space-y-6">
                <div>
                    <InputLabel htmlFor="name" value={t('Nama', 'Name')} />

                    <TextInput
                        id="name"
                        className="mt-1 block w-full"
                        value={data.name}
                        onChange={(e) => setData('name', e.target.value)}
                        required
                        isFocused
                        autoComplete="name"
                    />

                    <InputError className="mt-2" message={errors.name} />
                </div>

                <div>
                    <InputLabel htmlFor="username" value={t('Username (Login Opsional)', 'Username (Optional Login)')} />

                    <TextInput
                        id="username"
                        className="mt-1 block w-full font-mono"
                        value={data.username}
                        onChange={(e) => setData('username', e.target.value.toLowerCase().replace(/\s+/g, ''))}
                        placeholder="username_anda"
                        autoComplete="username"
                    />

                    <InputError className="mt-2" message={errors.username} />
                </div>

                <div>
                    <InputLabel htmlFor="email" value="Email" />

                    <TextInput
                        id="email"
                        type="email"
                        className="mt-1 block w-full"
                        value={data.email}
                        onChange={(e) => setData('email', e.target.value)}
                        required
                        autoComplete="username"
                    />

                    <InputError className="mt-2" message={errors.email} />
                </div>

                {/* Custom Operational Timezone */}
                <div className="rounded-xl border border-lime-500/30 bg-lime-500/[0.04] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Globe size={16} className="text-lime-500" />
                            <InputLabel
                                htmlFor="timezone"
                                value={t(
                                    'Zona Waktu / Jam Negara (Custom Timezone)',
                                    'Operational Timezone (Custom Country Clock)',
                                    '自定义运营时区（国家/地区时间）'
                                )}
                                className="!mb-0"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            {tzAutoSaved && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-black">
                                    <Check size={11} />
                                    {t('Tersimpan', 'Auto-Saved', '已自动保存')}
                                </span>
                            )}
                            <span className="px-2.5 py-1 rounded-md bg-neutral-900 dark:bg-neutral-950 border border-lime-500/40 text-lime-400 font-mono text-xs font-black">
                                {activeTzMeta.abbr} • {clockPreview}
                            </span>
                        </div>
                    </div>

                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {t(
                            'Pilih jam sesuai negara Anda (WIB, China, Iran, Amerika, dll). Jam di Prefix Tracker dan Pola Jam OTP (Probabilitas) otomatis menyesuaikan zona waktu ini.',
                            'Choose your local country clock (WIB, China, Iran, America, etc.). Prefix Tracker and OTP Time Pattern Probability will automatically adjust to this timezone.',
                            '选择您所在国家/地区的本地时间（中国北京时间、印尼 WIB、伊朗、美国等）。前缀追踪器与来码时段概率页面将自动同步切换为该时区。'
                        )}
                    </p>

                    <div className="flex flex-wrap gap-1.5">
                        {quickTimezones.map((qt) => {
                            const active = data.timezone === qt.tz;
                            return (
                                <button
                                    key={qt.tz}
                                    type="button"
                                    onClick={() => applyTimezoneInstant(qt.tz)}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-black transition-all border ${
                                        active
                                            ? 'bg-lime-500 text-neutral-950 border-lime-500 shadow-sm'
                                            : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700 hover:border-lime-500/60'
                                    }`}
                                >
                                    {t(qt.id, qt.en, qt.zh)}
                                </button>
                            );
                        })}
                    </div>

                    <select
                        id="timezone"
                        value={data.timezone}
                        onChange={(e) => applyTimezoneInstant(e.target.value)}
                        className="block w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2.5 text-xs sm:text-sm font-bold text-neutral-900 dark:text-white focus:border-lime-500 focus:ring-lime-500 outline-none"
                    >
                        {TIMEZONE_OPTIONS.map((opt) => (
                            <option key={opt.tz} value={opt.tz}>
                                {t(opt.labelId, opt.labelEn, opt.labelZh)}
                            </option>
                        ))}
                    </select>

                    <InputError className="mt-1" message={errors.timezone} />
                </div>

                {mustVerifyEmail && user.email_verified_at === null && (
                    <div>
                        <p className="mt-2 text-xs sm:text-sm text-neutral-700 dark:text-neutral-300">
                            {t('Alamat email Anda belum terverifikasi.', 'Your email address is unverified.')}{' '}
                            <Link
                                href={route('verification.send')}
                                method="post"
                                as="button"
                                className="rounded-md text-xs sm:text-sm font-bold text-lime-500 underline hover:text-lime-400 focus:outline-none"
                            >
                                {t('Klik di sini untuk mengirim ulang email verifikasi.', 'Click here to re-send the verification email.')}
                            </Link>
                        </p>

                        {status === 'verification-link-sent' && (
                            <div className="mt-2 text-xs sm:text-sm font-medium text-emerald-500 dark:text-emerald-400">
                                {t(
                                    'Tautan verifikasi baru telah dikirim ke alamat email Anda.',
                                    'A new verification link has been sent to your email address.'
                                )}
                            </div>
                        )}
                    </div>
                )}

                <div className="flex items-center gap-4">
                    <PrimaryButton disabled={processing}>{t('Simpan', 'Save')}</PrimaryButton>

                    <Transition
                        show={recentlySuccessful}
                        enter="transition ease-in-out"
                        enterFrom="opacity-0"
                        leave="transition ease-in-out"
                        leaveTo="opacity-0"
                    >
                        <p className="text-xs font-bold text-lime-500">
                            {t('Tersimpan.', 'Saved.')}
                        </p>
                    </Transition>
                </div>
            </form>
        </section>
    );
}
