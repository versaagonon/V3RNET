import PrimaryButton from '@/Components/PrimaryButton';
import GuestLayout from '@/Layouts/GuestLayout';
import { Head, Link, useForm } from '@inertiajs/react';
import { FormEventHandler } from 'react';
import { useLang } from '@/lib/i18n';

export default function VerifyEmail({ status }: { status?: string }) {
    const { t } = useLang();
    const { post, processing } = useForm({});

    const submit: FormEventHandler = (e) => {
        e.preventDefault();

        post(route('verification.send'));
    };

    return (
        <GuestLayout>
            <Head title={t('Verifikasi Email', 'Email Verification')} />

            <div className="text-center mb-5">
                <h1 className="text-xl sm:text-2xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase italic">
                    {t('VERIFIKASI EMAIL', 'EMAIL VERIFICATION')}
                </h1>
            </div>

            <div className="mb-5 text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                {t(
                    'Terima kasih telah bergabung! Sebelum melanjutkan, mohon verifikasi alamat email Anda melalui tautan yang telah kami kirimkan. Jika belum menerima email, Anda dapat meminta kirim ulang di bawah ini.',
                    "Thanks for signing up! Before getting started, could you verify your email address by clicking on the link we just emailed to you? If you didn't receive the email, we will gladly send you another."
                )}
            </div>

            {status === 'verification-link-sent' && (
                <div className="mb-5 p-3 rounded-md bg-lime-500/10 border border-lime-500/30 text-xs font-bold text-lime-600 dark:text-lime-400">
                    {t(
                        'Tautan verifikasi baru telah dikirim ke alamat email Anda.',
                        'A new verification link has been sent to the email address you provided during registration.'
                    )}
                </div>
            )}

            <form onSubmit={submit}>
                <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <PrimaryButton className="w-full sm:w-auto" disabled={processing}>
                        {t('Kirim Ulang Email Verifikasi', 'Resend Verification Email')}
                    </PrimaryButton>

                    <Link
                        href={route('logout')}
                        method="post"
                        as="button"
                        className="rounded-md text-xs font-black uppercase tracking-wider text-neutral-500 underline hover:text-red-500 dark:text-neutral-400 dark:hover:text-red-400"
                    >
                        {t('Keluar', 'Log Out')}
                    </Link>
                </div>
            </form>
        </GuestLayout>
    );
}
