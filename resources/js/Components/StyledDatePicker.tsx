import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';

interface StyledDatePickerProps {
    value: string; // YYYY-MM-DD
    max?: string; // YYYY-MM-DD
    onChange: (value: string) => void;
    className?: string;
    todayLabel?: string;
}

const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function parseYmd(ymd: string): { year: number; month: number; day: number } {
    const [y, m, d] = ymd.split('-').map((n) => parseInt(n, 10));
    const now = new Date();
    return {
        year: Number.isFinite(y) ? y : now.getFullYear(),
        month: Number.isFinite(m) ? m - 1 : now.getMonth(),
        day: Number.isFinite(d) ? d : now.getDate(),
    };
}

function toYmd(year: number, monthIndex: number, day: number): string {
    const mm = String(monthIndex + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
}

export default function StyledDatePicker({
    value,
    max,
    onChange,
    className = '',
    todayLabel = 'Today',
}: StyledDatePickerProps) {
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);

    const parsedValue = useMemo(() => parseYmd(value), [value]);
    const [viewYear, setViewYear] = useState(parsedValue.year);
    const [viewMonth, setViewMonth] = useState(parsedValue.month);

    useEffect(() => {
        setViewYear(parsedValue.year);
        setViewMonth(parsedValue.month);
    }, [parsedValue.year, parsedValue.month]);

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

    const daysGrid = useMemo(() => {
        const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
        const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();
        const cells: Array<{ day: number | null; ymd: string | null }> = [];

        for (let i = 0; i < firstDayOfWeek; i++) {
            cells.push({ day: null, ymd: null });
        }
        for (let d = 1; d <= totalDays; d++) {
            cells.push({ day: d, ymd: toYmd(viewYear, viewMonth, d) });
        }
        return cells;
    }, [viewYear, viewMonth]);

    const handlePrevMonth = () => {
        if (viewMonth === 0) {
            setViewMonth(11);
            setViewYear((y) => y - 1);
        } else {
            setViewMonth((m) => m - 1);
        }
    };

    const handleNextMonth = () => {
        if (viewMonth === 11) {
            setViewMonth(0);
            setViewYear((y) => y + 1);
        } else {
            setViewMonth((m) => m + 1);
        }
    };

    const displayDate = useMemo(() => {
        const { year, month, day } = parsedValue;
        const shortMonth = MONTH_NAMES[month]?.slice(0, 3) ?? '';
        return `${String(day).padStart(2, '0')} ${shortMonth} ${year}`;
    }, [parsedValue]);

    return (
        <div ref={containerRef} className={`relative inline-block ${className}`}>
            <button
                type="button"
                onClick={() => setOpen((prev) => !prev)}
                aria-expanded={open}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-md bg-neutral-50 dark:bg-neutral-950 border transition-all text-xs font-mono font-bold text-neutral-800 dark:text-neutral-200 outline-none ${
                    open
                        ? 'border-lime-500 ring-2 ring-lime-500/25 shadow-sm shadow-lime-500/10'
                        : 'border-neutral-200 dark:border-neutral-800 hover:border-lime-500/50'
                }`}
            >
                <CalendarIcon size={13} className="text-lime-500 flex-shrink-0" />
                <span>{displayDate}</span>
            </button>

            <AnimatePresence>
                {open && (
                    <motion.div
                        initial={{ opacity: 0, y: -6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.98 }}
                        transition={{ duration: 0.14, ease: 'easeOut' }}
                        className="absolute right-0 z-50 mt-2 w-72 rounded-xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-200 dark:border-neutral-800 shadow-2xl shadow-black/25 dark:shadow-black/60 p-3.5"
                    >
                        <div className="flex items-center justify-between mb-3">
                            <button
                                type="button"
                                onClick={handlePrevMonth}
                                className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-500 transition-colors"
                            >
                                <ChevronLeft size={14} />
                            </button>
                            <span className="text-xs font-black uppercase tracking-wider text-neutral-900 dark:text-white">
                                {MONTH_NAMES[viewMonth]} {viewYear}
                            </span>
                            <button
                                type="button"
                                onClick={handleNextMonth}
                                className="p-1.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-lime-500 transition-colors"
                            >
                                <ChevronRight size={14} />
                            </button>
                        </div>

                        <div className="grid grid-cols-7 gap-1 mb-1.5 text-center">
                            {WEEKDAYS.map((day) => (
                                <div
                                    key={day}
                                    className="text-[10px] font-black uppercase tracking-wider text-neutral-400 py-1"
                                >
                                    {day}
                                </div>
                            ))}
                        </div>

                        <div className="grid grid-cols-7 gap-1">
                            {daysGrid.map((cell, idx) => {
                                if (!cell.day || !cell.ymd) {
                                    return <div key={`empty-${idx}`} className="h-8" />;
                                }

                                const isSelected = cell.ymd === value;
                                const isDisabled = Boolean(max && cell.ymd > max);
                                const isToday = Boolean(max && cell.ymd === max);

                                return (
                                    <button
                                        key={cell.ymd}
                                        type="button"
                                        disabled={isDisabled}
                                        onClick={() => {
                                            onChange(cell.ymd!);
                                            setOpen(false);
                                        }}
                                        className={`h-8 rounded-md text-xs font-mono font-bold transition-all flex items-center justify-center ${
                                            isDisabled
                                                ? 'text-neutral-300 dark:text-neutral-700 cursor-not-allowed'
                                                : isSelected
                                                  ? 'bg-lime-500 text-neutral-950 font-black shadow-sm shadow-lime-500/30'
                                                  : isToday
                                                    ? 'bg-lime-500/15 text-lime-600 dark:text-lime-400 border border-lime-500/30 hover:bg-lime-500/25'
                                                    : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                        }`}
                                    >
                                        {cell.day}
                                    </button>
                                );
                            })}
                        </div>

                        {max && (
                            <div className="mt-3 pt-2.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
                                <span className="text-[10px] font-mono text-neutral-400">{value}</span>
                                <button
                                    type="button"
                                    onClick={() => {
                                        onChange(max);
                                        setOpen(false);
                                    }}
                                    className="px-2.5 py-1 rounded bg-lime-500/15 hover:bg-lime-500/25 text-lime-600 dark:text-lime-400 text-[10px] font-black uppercase tracking-wider transition-colors"
                                >
                                    {todayLabel}
                                </button>
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
