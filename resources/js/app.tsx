import '../css/app.css';
import './bootstrap';
import { Component, ErrorInfo, ReactNode } from 'react';
import { initPwaEngine } from './lib/pwa';
import {
    installInstantInertiaRouter,
    registerPageGlob,
    resolveCachedPageComponent,
} from './lib/realtimeNav';

import { createInertiaApp } from '@inertiajs/react';
import { createRoot } from 'react-dom/client';

initPwaEngine();

const appName = import.meta.env.VITE_APP_NAME || 'V3RNET';

class RootErrorBoundary extends Component<
    { children: ReactNode },
    { hasError: boolean; message: string }
> {
    constructor(props: { children: ReactNode }) {
        super(props);
        this.state = { hasError: false, message: '' };
    }

    static getDerivedStateFromError(error: unknown) {
        return {
            hasError: true,
            message: error instanceof Error ? error.message : 'Unexpected UI error',
        };
    }

    componentDidCatch(error: unknown, info: ErrorInfo) {
        console.error('[V3RNET UI ErrorBoundary]', error, info);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="min-h-[100dvh] bg-neutral-950 text-neutral-100 flex items-center justify-center p-6">
                    <div className="w-full max-w-md rounded-2xl bg-neutral-900 border border-neutral-800 p-6 space-y-4 text-center shadow-2xl">
                        <div className="text-xs font-black uppercase tracking-widest text-lime-500">
                            V3RNET SYSTEM RECOVERY
                        </div>
                        <p className="text-sm font-bold text-neutral-200">
                            Pembaruan halaman terdeteksi. Silakan muat ulang untuk menyinkronkan aset terbaru.
                        </p>
                        {this.state.message && (
                            <p className="text-[11px] font-mono text-neutral-400 break-words bg-neutral-950 p-2.5 rounded-lg border border-neutral-800">
                                {this.state.message}
                            </p>
                        )}
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="w-full py-2.5 px-4 rounded-xl bg-lime-500 hover:bg-lime-400 text-neutral-950 text-xs font-black uppercase tracking-wider transition-colors"
                        >
                            Muat Ulang Sekarang
                        </button>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

const pages = import.meta.glob('./Pages/**/*.tsx');
registerPageGlob(pages);

createInertiaApp({
    title: (title) => `${title} - ${appName}`,
    resolve: async (name) => {
        try {
            const mod = await resolveCachedPageComponent(name);
            try {
                sessionStorage.removeItem('v3rnet_chunk_reload');
            } catch {
                // ignore storage restrictions
            }
            return mod;
        } catch (err) {
            // Auto-recover once if an open SPA tab has an older Vite manifest after deployment
            try {
                const key = 'v3rnet_chunk_reload';
                if (!sessionStorage.getItem(key)) {
                    sessionStorage.setItem(key, '1');
                    window.location.reload();
                }
            } catch {
                // ignore storage restrictions
            }
            throw err;
        }
    },
    setup({ el, App, props }) {
        installInstantInertiaRouter(props.initialPage);
        const root = createRoot(el);

        root.render(
            <RootErrorBoundary>
                <App {...props} />
            </RootErrorBoundary>,
        );
    },
    progress: {
        delay: 350,
        color: '#84cc16',
        showSpinner: false,
    },
});
