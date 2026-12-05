import { LabelHTMLAttributes } from 'react';

export default function InputLabel({
    value,
    className = '',
    children,
    ...props
}: LabelHTMLAttributes<HTMLLabelElement> & { value?: string }) {
    return (
        <label
            {...props}
            className={
                `block text-[10px] font-black uppercase tracking-widest text-neutral-500 dark:text-neutral-400 ` +
                className
            }
        >
            {value ? value : children}
        </label>
    );
}
