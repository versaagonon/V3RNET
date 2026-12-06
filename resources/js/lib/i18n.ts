import { useState, useEffect, useCallback } from 'react';

export type Lang = 'id' | 'en';

const STORAGE_KEY = 'v3rnet_lang';
const EVENT_NAME = 'v3rnet:lang-change';

function getStoredLang(): Lang {
    if (typeof window === 'undefined') return 'id';
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'en' ? 'en' : 'id';
}

function syncHtmlLang(lang: Lang): void {
    if (typeof document !== 'undefined') {
        document.documentElement.lang = lang;
    }
}

export function setGlobalLang(next: Lang) {
    if (typeof window === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, next);
    syncHtmlLang(next);
    window.dispatchEvent(new CustomEvent<Lang>(EVENT_NAME, { detail: next }));
}

export function useLang() {
    const [lang, setLangState] = useState<Lang>(getStoredLang);

    useEffect(() => {
        syncHtmlLang(getStoredLang());

        const handleSync = (e: Event) => {
            const detail = (e as CustomEvent<Lang>).detail;
            const resolved = detail || getStoredLang();
            syncHtmlLang(resolved);
            setLangState(resolved);
        };
        const handleStorage = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) {
                const resolved: Lang = e.newValue === 'en' ? 'en' : 'id';
                syncHtmlLang(resolved);
                setLangState(resolved);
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
        const next: Lang = getStoredLang() === 'id' ? 'en' : 'id';
        setGlobalLang(next);
        setLangState(next);
    }, []);

    const t = useCallback(
        (idText: string, enText: string) => (lang === 'id' ? idText : enText),
        [lang]
    );

    return { lang, setLang, toggleLang, t };
}
