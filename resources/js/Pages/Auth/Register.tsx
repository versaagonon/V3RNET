import InputError from '@/Components/InputError';
import InputLabel from '@/Components/InputLabel';
import PrimaryButton from '@/Components/PrimaryButton';
import TextInput from '@/Components/TextInput';
import GuestLayout from '@/Layouts/GuestLayout';
import { Head, Link, useForm } from '@inertiajs/react';
import { FormEventHandler } from 'react';
import { useLang } from '@/lib/i18n';
import { UserPlus } from 'lucide-react';

export default function Register() {
    const { t } = useLang();
    const { data, setData, post, processing, errors, reset } = useForm({
        name: '',
        email: '',
        password: '',
        password_confirmation: '',
    });

    const submit: FormEventHandler = (e) => {
        e.preventDefault();

        post(route('register'), {
            onFinish: () => reset('password', 'password_confirmation'),
        });
    };

    return (
        <GuestLayout>
            <Head title={t('Daftar Akun V3RNET', 'V3RNET Register')} />

            <div className="text-center mb-6 sm:mb-8">
                <h1 className="text-xl sm:text-2xl font-black tracking-tighter text-neutral-900 dark:text-white uppercase italic">
                    {t('DAFTAR AKUN V3RNET', 'CREATE V3RNET ACCOUNT')}
                </h1>
                <p className="text-[10px] font-bold text-neutral-500 dark:text-neutral-400 tracking-[0.2em] uppercase mt-2 italic">
                    {t('Registrasi Operator Jaringan OTP', 'OTP Network Operator Registration')}
                </p>
            </div>

            <form onSubmit={submit} className="space-y-4">
                <div>
                    <InputLabel htmlFor="name" value={t('Nama Lengkap', 'Full Name')} />

                    <TextInput
                        id="name"
                        name="name"
                        value={data.name}
                        className="mt-1.5 block w-full"
                        autoComplete="name"
                        isFocused={true}
                        placeholder={t('Masukkan nama Anda', 'Enter your name')}
                        onChange={(e) => setData('name', e.target.value)}
                        required
                    />

                    <InputError message={errors.name} className="mt-2" />
                </div>

                <div>
                    <InputLabel htmlFor="email" value={t('Alamat Email', 'Email Address')} />

                    <TextInput
                        id="email"
                        type="email"
                        name="email"
                        value={data.email}
                        className="mt-1.5 block w-full"
                        autoComplete="username"
                        placeholder="operator@v3rnet.io"
                        onChange={(e) => setData('email', e.target.value)}
                        required
                    />

                    <InputError message={errors.email} className="mt-2" />
                </div>

                <div>
                    <InputLabel htmlFor="password" value={t('Kata Sandi', 'Password')} />

                    <TextInput
                        id="password"
                        type="password"
                        name="password"
                        value={data.password}
                        className="mt-1.5 block w-full"
                        autoComplete="new-password"
                        placeholder="••••••••"
                        onChange={(e) => setData('password', e.target.value)}
                        required
                    />

                    <InputError message={errors.password} className="mt-2" />
                </div>

                <div>
                    <InputLabel
                        htmlFor="password_confirmation"
                        value={t('Konfirmasi Kata Sandi', 'Confirm Password')}
                    />

                    <TextInput
                        id="password_confirmation"
                        type="password"
                        name="password_confirmation"
                        value={data.password_confirmation}
                        className="mt-1.5 block w-full"
                        autoComplete="new-password"
                        placeholder="••••••••"
                        onChange={(e) => setData('password_confirmation', e.target.value)}
                        required
                    />

                    <InputError message={errors.password_confirmation} className="mt-2" />
                </div>

                <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <Link
                        href={route('login')}
                        className="text-[11px] font-bold text-neutral-500 dark:text-neutral-400 underline hover:text-lime-500 transition-colors uppercase tracking-wider text-center sm:text-left"
                    >
                        {t('Sudah punya akun? Masuk', 'Already registered? Sign In')}
                    </Link>

                    <PrimaryButton className="w-full sm:w-auto gap-2 py-3.5" disabled={processing}>
                        <UserPlus size={14} />
                        {t('DAFTAR', 'REGISTER')}
                    </PrimaryButton>
                </div>
            </form>
        </GuestLayout>
    );
}
