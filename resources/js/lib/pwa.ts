import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
    readonly platforms: string[];
    readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    prompt(): Promise<void>;
}

interface PwaSnapshot {
    canInstallNative: boolean;
    isStandalone: boolean;
    isIosInstallable: boolean;
    isFullscreen: boolean;
    supportsFullscreen: boolean;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
let initialized = false;

function detectStandalone(): boolean {
    if (typeof window === 'undefined') return false;
    return (
        window.matchMedia?.('(display-mode: fullscreen)').matches ||
        window.matchMedia?.('(display-mode: standalone)').matches ||
        window.matchMedia?.('(display-mode: minimal-ui)').matches ||
        Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
    );
}

function detectIosInstallable(): boolean {
    if (typeof window === 'undefined') return false;
    if (detectStandalone()) return false;
    const ua = window.navigator.userAgent || '';
    const isIosDevice =
        /iPad|iPhone|iPod/.test(ua) ||
        (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    return isIosDevice;
}

function detectFullscreen(): boolean {
    if (typeof document === 'undefined') return false;
    return Boolean(
        document.fullscreenElement ||
            (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement
    );
}

function detectSupportsFullscreen(): boolean {
    if (typeof document === 'undefined') return false;
    return Boolean(
        document.fullscreenEnabled ||
            (document as Document & { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled
    );
}

export function syncPlatformPwaClass(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isAndroid = /Android/i.test(window.navigator.userAgent || '');
    const isStandalonePwa = detectStandalone();
    document.documentElement.classList.toggle('android-pwa', isAndroid && isStandalonePwa);
}

function notifyListeners(): void {
    syncPlatformPwaClass();
    listeners.forEach((fn) => fn());
}

export function initPwaEngine(): void {
    if (initialized || typeof window === 'undefined') return;
    initialized = true;
    syncPlatformPwaClass();

    window.addEventListener('beforeinstallprompt', (e: Event) => {
        e.preventDefault();
        deferredInstallPrompt = e as BeforeInstallPromptEvent;
        notifyListeners();
    });

    window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        notifyListeners();
    });

    document.addEventListener('fullscreenchange', notifyListeners);
    document.addEventListener('webkitfullscreenchange', notifyListeners);

    const mqFullscreen = window.matchMedia?.('(display-mode: fullscreen)');
    const mqStandalone = window.matchMedia?.('(display-mode: standalone)');
    mqFullscreen?.addEventListener?.('change', notifyListeners);
    mqStandalone?.addEventListener?.('change', notifyListeners);

    if ('serviceWorker' in navigator) {
        const registerSw = () => {
            navigator.serviceWorker
                .register('/sw.js', { scope: '/' })
                .then((reg) => {
                    if (reg.waiting) {
                        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
                    }
                    reg.addEventListener('updatefound', () => {
                        const installing = reg.installing;
                        if (!installing) return;
                        installing.addEventListener('statechange', () => {
                            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                                installing.postMessage({ type: 'SKIP_WAITING' });
                            }
                        });
                    });
                })
                .catch(() => {
                    // Silent fallback on unsupported schemes
                });
        };

        if (document.readyState === 'complete') {
            registerSw();
        } else {
            window.addEventListener('load', registerSw, { once: true });
        }
    }
}

export function syncThemeColorMeta(isDark: boolean): void {
    if (typeof document === 'undefined') return;
    const html = document.documentElement;
    const bg = isDark ? '#0a0a0a' : '#fafafa';

    html.classList.toggle('dark', isDark);
    html.style.backgroundColor = bg;
    html.style.colorScheme = isDark ? 'dark' : 'light';

    if (document.body) {
        document.body.style.backgroundColor = bg;
    }

    const meta = document.getElementById('v3rnet-theme-color');
    if (meta) {
        meta.setAttribute('content', bg);
    }

    const appleBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (appleBar) {
        appleBar.setAttribute('content', isDark ? 'black-translucent' : 'default');
    }
}

export function getPwaSnapshot(): PwaSnapshot {
    const standalone = detectStandalone();
    return {
        canInstallNative: !standalone && deferredInstallPrompt !== null,
        isStandalone: standalone,
        isIosInstallable: detectIosInstallable(),
        isFullscreen: detectFullscreen(),
        supportsFullscreen: detectSupportsFullscreen(),
    };
}

export async function triggerNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    if (!deferredInstallPrompt) return 'unavailable';
    try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
            deferredInstallPrompt = null;
        }
        notifyListeners();
        return choice.outcome;
    } catch {
        return 'unavailable';
    }
}

export async function toggleAppFullscreen(): Promise<void> {
    if (typeof document === 'undefined') return;
    try {
        const docAny = document as Document & {
            webkitFullscreenElement?: Element;
            webkitExitFullscreen?: () => Promise<void>;
        };
        const elAny = document.documentElement as HTMLElement & {
            webkitRequestFullscreen?: () => Promise<void>;
        };

        if (document.fullscreenElement || docAny.webkitFullscreenElement) {
            if (document.exitFullscreen) {
                await document.exitFullscreen();
            } else if (docAny.webkitExitFullscreen) {
                await docAny.webkitExitFullscreen();
            }
        } else if (elAny.requestFullscreen) {
            await elAny.requestFullscreen();
        } else if (elAny.webkitRequestFullscreen) {
            await elAny.webkitRequestFullscreen();
        }
    } catch {
        // Ignore if blocked by gesture policy
    } finally {
        notifyListeners();
    }
}

export function usePwa(): PwaSnapshot {
    const [state, setState] = useState<PwaSnapshot>(() => getPwaSnapshot());

    useEffect(() => {
        initPwaEngine();
        const update = () => setState(getPwaSnapshot());
        listeners.add(update);
        update();
        return () => {
            listeners.delete(update);
        };
    }, []);

    return state;
}
