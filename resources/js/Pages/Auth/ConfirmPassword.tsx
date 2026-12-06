import InputError from '@/Components/InputError';
import InputLabel from '@/Components/InputLabel';
import PrimaryButton from '@/Components/PrimaryButton';
import TextInput from '@/Components/TextInput';
import GuestLayout from '@/Layouts/GuestLayout';
import { Head, useForm } from '@inertiajs/react';
import { FormEventHandler } from 'react';
import { useLang } from '@/lib/i18n';

export default function ConfirmPassword() {
    const { t } = useLang();
    const { data, setData, post, processing, errors, reset } = useForm({
        password: '',
    });

    const submit: FormEventHandler = (e) => {
        e.preventDefault();

        post(route('password.confirm'), {
            onFinish: () => reset('password'),
        });
    };

    return (
        <GuestLayout>
            <Head title={t('Konfirmasi Kata Sandi', 'Confirm Password')} />

            <div className="text-center mb-5">
                <h1 className="text-xl sm:text-2xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase italic">
                    {t('KONFIRMASI KEAMANAN', 'SECURITY CONFIRMATION')}
                </h1>
            </div>

            <div className="mb-5 text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                {t(
                    'Ini adalah area aman aplikasi. Mohon masukkan kembali kata sandi Anda sebelum melanjutkan.',
                    'This is a secure area of the application. Please confirm your password before continuing.'
                )}
            </div>

            <form onSubmit={submit} className="space-y-4">
                <div>
                    <InputLabel htmlFor="password" value={t('Kata Sandi', 'Password')} />

                    <TextInput
                        id="password"
                        type="password"
                        name="password"
                        value={data.password}
                        className="mt-1.5 block w-full"
                        isFocused={true}
                        placeholder="••••••••"
                        onChange={(e) => setData('password', e.target.value)}
                    />

                    <InputError message={errors.password} className="mt-2" />
                </div>

                <div className="pt-2 flex items-center justify-end">
                    <PrimaryButton className="w-full py-3.5" disabled={processing}>
                        {t('KONFIRMASI', 'CONFIRM')}
                    </PrimaryButton>
                </div>
            </form>
        </GuestLayout>
    );
}
