import { useState, useEffect, useCallback } from 'react';

export type Lang = 'id' | 'en';

const STORAGE_KEY = 'v3rnet_lang';
const EVENT_NAME = 'v3rnet:lang-change';

function getStoredLang(): Lang {
    if (typeof window === 'undefined') return 'id';
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'en' ? 'en' : 'id';
}

export function setGlobalLang(next: Lang) {
    if (typeof window === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, next);
    window.dispatchEvent(new CustomEvent<Lang>(EVENT_NAME, { detail: next }));
}

export function useLang() {
    const [lang, setLangState] = useState<Lang>(getStoredLang);

    useEffect(() => {
        const handleSync = (e: Event) => {
            const detail = (e as CustomEvent<Lang>).detail;
            setLangState(detail || getStoredLang());
        };
        const handleStorage = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) {
                setLangState(e.newValue === 'en' ? 'en' : 'id');
            }
        };
        window.addEventListener(EVENT_NAME, handleSync);
        window.addEventListener('storage', handleStorage);
        return () => {
            window.removeEventListener(EVENT_NAME, handleSync);
            window.removeEventListener('storage', handleStorage);
        };
    }, []);

    const setLang = useCallback((next: Lang) => {
        setGlobalLang(next);
        setLangState(next);
    }, []);

    const toggleLang = useCallback(() => {
        setLang(lang === 'id' ? 'en' : 'id');
    }, [lang, setLang]);

    const t = useCallback(
        (idText: string, enText: string) => (lang === 'id' ? idText : enText),
        [lang]
    );

    return { lang, setLang, toggleLang, t };
}
