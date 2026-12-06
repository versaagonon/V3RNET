import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';

export interface StyledSelectOption {
    value: string;
    label: string;
    badge?: string | number;
}

interface StyledSelectProps {
    value: string;
    onChange: (value: string) => void;
    options: StyledSelectOption[];
    placeholder?: string;
    icon?: React.ReactNode;
    className?: string;
    buttonClassName?: string;
    menuClassName?: string;
    align?: 'left' | 'right';
}

export default function StyledSelect({
    value,
    onChange,
    options,
    placeholder = 'Select...',
    icon,
    className = '',
    buttonClassName = '',
    menuClassName = '',
    align = 'left',
}: StyledSelectProps) {
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);

    const selected = options.find((opt) => opt.value === value);

    useEffect(() => {
        if (!open) return;

        const handleClickOutside = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setOpen(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open]);

    return (
        <div ref={containerRef} className={`relative inline-block ${className}`}>
            <button
                type="button"
                onClick={() => setOpen((prev) => !prev)}
                aria-expanded={open}
                className={`flex items-center justify-between gap-2.5 w-full px-3.5 py-2.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border transition-all text-xs font-black uppercase tracking-wider text-neutral-800 dark:text-neutral-200 outline-none ${
                    open
                        ? 'border-lime-500 ring-2 ring-lime-500/25 shadow-sm shadow-lime-500/10'
                        : 'border-neutral-200 dark:border-neutral-800 hover:border-lime-500/50'
                } ${buttonClassName}`}
            >
                <span className="flex items-center gap-2 min-w-0 truncate">
                    {icon && <span className="text-lime-500 flex-shrink-0">{icon}</span>}
                    <span className="truncate">{selected ? selected.label : placeholder}</span>
                </span>
                <ChevronDown
                    size={14}
                    className={`flex-shrink-0 text-neutral-400 transition-transform duration-200 ${
                        open ? 'rotate-180 text-lime-500' : ''
                    }`}
                />
            </button>

            <AnimatePresence>
                {open && (
                    <motion.div
                        initial={{ opacity: 0, y: -6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.98 }}
                        transition={{ duration: 0.14, ease: 'easeOut' }}
                        className={`absolute z-50 mt-1.5 min-w-full w-max max-w-[290px] rounded-lg bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 shadow-2xl shadow-black/25 dark:shadow-black/60 overflow-hidden ${
                            align === 'right' ? 'right-0' : 'left-0'
                        } ${menuClassName}`}
                    >
                        <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
                            {options.map((option) => {
                                const isActive = option.value === value;
                                return (
                                    <button
                                        key={option.value}
                                        type="button"
                                        onClick={() => {
                                            onChange(option.value);
                                            setOpen(false);
                                        }}
                                        className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md text-left text-xs font-bold uppercase tracking-wider transition-colors ${
                                            isActive
                                                ? 'bg-lime-500/15 text-lime-600 dark:text-lime-400 border border-lime-500/30'
                                                : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800/80 border border-transparent'
                                        }`}
                                    >
                                        <span className="truncate">{option.label}</span>
                                        <span className="flex items-center gap-1.5 flex-shrink-0">
                                            {option.badge !== undefined && (
                                                <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-mono font-bold text-neutral-500 dark:text-neutral-400">
                                                    {option.badge}
                                                </span>
                                            )}
                                            {isActive && <Check size={13} className="text-lime-500" />}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
