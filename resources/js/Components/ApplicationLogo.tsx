import { HTMLAttributes } from 'react';

interface Props extends HTMLAttributes<HTMLDivElement> {
    showText?: boolean;
    tone?: 'auto' | 'light' | 'dark';
}

export default function ApplicationLogo({
    showText = true,
    tone = 'auto',
    className = '',
    ...props
}: Props) {
    const primaryTextClass =
        tone === 'light'
            ? 'text-white'
            : tone === 'dark'
            ? 'text-neutral-900'
            : 'text-neutral-900 dark:text-white';

    return (
        <div {...props} className={`inline-flex items-center gap-1.5 sm:gap-2 ${className}`}>
            <img
                src="/images/logo.png"
                alt="V3RNET Logo"
                className="w-6 h-6 sm:w-8 sm:h-8 object-contain flex-shrink-0"
            />
            {showText && (
                <div className="flex flex-col leading-none">
                    <span
                        className={`${primaryTextClass} italic font-black tracking-tighter uppercase whitespace-nowrap text-lg sm:text-2xl`}
                    >
                        V3R<span className="text-lime-500">NET</span>
                    </span>
                </div>
            )}
        </div>
    );
}
