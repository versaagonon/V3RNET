import { ReactNode } from 'react';
import AuthenticatedLayout from '@/Layouts/AuthenticatedLayout';
import { PageProps } from '@/types';
import { Head } from '@inertiajs/react';
import DeleteUserForm from './Partials/DeleteUserForm';
import UpdatePasswordForm from './Partials/UpdatePasswordForm';
import UpdateProfileInformationForm from './Partials/UpdateProfileInformationForm';
import { useLang } from '@/lib/i18n';

export default function Edit({
    mustVerifyEmail,
    status,
}: PageProps<{ mustVerifyEmail: boolean; status?: string }>) {
    const { t } = useLang();

    return (
        <>
            <Head title={t('Profil', 'Profile')} />
            <div className="mb-6 sm:mb-8">
                <span className="text-[10px] font-black tracking-[0.3em] text-lime-500 uppercase">
                    {t('PENGATURAN AKUN V3RNET', 'V3RNET ACCOUNT SETTINGS')}
                </span>
                <h2 className="text-3xl font-black text-neutral-900 dark:text-white uppercase tracking-tighter italic leading-none mt-1">
                    {t('PROFIL', 'OPERATOR')} <span className="text-lime-500">{t('PENGGUNA', 'PROFILE')}</span>
                </h2>
            </div>

            <div className="space-y-6 max-w-4xl">
                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8">
                    <UpdateProfileInformationForm
                        mustVerifyEmail={mustVerifyEmail}
                        status={status}
                        className="max-w-xl"
                    />
                </div>

                <div className="rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8">
                    <UpdatePasswordForm className="max-w-xl" />
                </div>

                <div className="rounded-md bg-white dark:bg-neutral-900 border border-red-500/25 p-6 sm:p-8">
                    <DeleteUserForm className="max-w-xl" />
                </div>
            </div>
        </>
    );
}

Edit.layout = (page: ReactNode) => <AuthenticatedLayout>{page}</AuthenticatedLayout>;
