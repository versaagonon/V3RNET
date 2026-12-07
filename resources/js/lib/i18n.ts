import { useState, useEffect, useCallback } from 'react';
import { translateToZh } from './zhDictionary';

export type Lang = 'id' | 'en' | 'zh';

export const LANG_OPTIONS: { code: Lang; short: string; label: string }[] = [
    { code: 'id', short: 'ID', label: 'Indonesia' },
    { code: 'en', short: 'EN', label: 'English' },
    { code: 'zh', short: '中文', label: '简体中文' },
];

const STORAGE_KEY = 'v3rnet_lang';
const EVENT_NAME = 'v3rnet:lang-change';

function normalizeLang(raw: unknown): Lang | null {
    if (raw === 'id' || raw === 'en' || raw === 'zh') {
        return raw;
    }
    return null;
}

function detectBrowserFallbackLang(): Lang {
    if (typeof window === 'undefined') return 'id';

    const serverDetected = normalizeLang((window as unknown as { __V3RNET_DETECTED_LANG__?: string }).__V3RNET_DETECTED_LANG__);
    if (serverDetected) {
        return serverDetected;
    }

    const navLang = (window.navigator?.language || '').toLowerCase();
    if (navLang.startsWith('zh')) return 'zh';
    if (navLang.startsWith('id')) return 'id';

    try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        if (['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Macau', 'Asia/Chongqing'].includes(tz)) {
            return 'zh';
        }
        if (['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'Asia/Pontianak'].includes(tz)) {
            return 'id';
        }
    } catch {
        // Ignore Intl timezone error
    }

    return navLang ? 'en' : 'id';
}

function getStoredOrDetectedLang(): Lang {
    if (typeof window === 'undefined') return 'id';
    try {
        const stored = normalizeLang(localStorage.getItem(STORAGE_KEY));
        if (stored) return stored;
    } catch {
        // Ignore restricted storage
    }
    return detectBrowserFallbackLang();
}

function syncHtmlLang(lang: Lang): void {
    if (typeof document !== 'undefined') {
        document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    }
}

export function setGlobalLang(next: Lang) {
    if (typeof window === 'undefined') return;
    try {
        localStorage.setItem(STORAGE_KEY, next);
    } catch {
        // Ignore restricted storage
    }
    syncHtmlLang(next);
    window.dispatchEvent(new CustomEvent<Lang>(EVENT_NAME, { detail: next }));
}

export function useLang() {
    const [lang, setLangState] = useState<Lang>(getStoredOrDetectedLang);

    useEffect(() => {
        syncHtmlLang(getStoredOrDetectedLang());

        const handleSync = (e: Event) => {
            const detail = normalizeLang((e as CustomEvent<Lang>).detail);
            const resolved = detail || getStoredOrDetectedLang();
            syncHtmlLang(resolved);
            setLangState(resolved);
        };
        const handleStorage = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) {
                const resolved = normalizeLang(e.newValue) || detectBrowserFallbackLang();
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
        const current = getStoredOrDetectedLang();
        const next: Lang = current === 'id' ? 'en' : current === 'en' ? 'zh' : 'id';
        setGlobalLang(next);
        setLangState(next);
    }, []);

    const t = useCallback(
        (idText: string, enText: string, zhText?: string) => {
            if (lang === 'id') return idText;
            if (lang === 'zh') return zhText ?? translateToZh(enText, idText);
            return enText;
        },
        [lang]
    );

    return { lang, setLang, toggleLang, t };
}
