import { ButtonHTMLAttributes } from 'react';

export default function PrimaryButton({
    className = '',
    disabled,
    children,
    ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
    return (
        <button
            {...props}
            className={
                `inline-flex items-center justify-center rounded-md border border-transparent bg-lime-500 px-5 py-2.5 text-xs font-black uppercase tracking-widest text-neutral-950 transition duration-150 ease-in-out hover:bg-lime-400 focus:outline-none focus:ring-2 focus:ring-lime-500/50 active:scale-[0.98] ${
                    disabled && 'opacity-25'
                } ` + className
            }
            disabled={disabled}
        >
            {children}
        </button>
    );
}
