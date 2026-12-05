import { HTMLAttributes } from 'react';

interface Props extends HTMLAttributes<HTMLDivElement> {
    showText?: boolean;
}

export default function ApplicationLogo({ showText = true, className = '', ...props }: Props) {
    return (
        <div {...props} className={`inline-flex items-center gap-2 ${className}`}>
            <img
                src="/images/logo.png"
                alt="V3RNET Logo"
                className="w-7 h-7 sm:w-8 sm:h-8 object-contain flex-shrink-0"
            />
            {showText && (
                <div className="flex flex-col leading-none">
                    <span className="text-neutral-900 dark:text-white italic font-black tracking-tighter uppercase whitespace-nowrap text-xl sm:text-2xl">
                        V3R<span className="text-lime-500">NET</span>
                    </span>
                </div>
            )}
        </div>
    );
}
