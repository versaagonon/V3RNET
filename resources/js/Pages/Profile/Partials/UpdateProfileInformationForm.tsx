import InputError from '@/Components/InputError';
import InputLabel from '@/Components/InputLabel';
import PrimaryButton from '@/Components/PrimaryButton';
import TextInput from '@/Components/TextInput';
import { Transition } from '@headlessui/react';
import { Link, useForm, usePage } from '@inertiajs/react';
import { FormEventHandler } from 'react';
import { useLang } from '@/lib/i18n';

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

    const { data, setData, patch, errors, processing, recentlySuccessful } =
        useForm({
            name: user.name,
            username: user.username || '',
            email: user.email,
        });

    const submit: FormEventHandler = (e) => {
        e.preventDefault();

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
