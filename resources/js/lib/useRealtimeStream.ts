import { useEffect, useRef, useState } from 'react';
import { usePage } from '@inertiajs/react';
import { syncRealtimeChannelToNavStore } from './realtimeNav';

export type RealtimeChannel =
    | 'monitoring'
    | 'otps'
    | 'prefix_tracker'
    | 'prefix_analytics'
    | 'prefix_success'
    | 'console';

export type RealtimeStatus = 'connecting' | 'live' | 'fallback';

interface SharedRealtimeConfig {
    token?: string;
    path?: string;
    local_port?: number;
}

interface UseRealtimeOptions<T> {
    channel: RealtimeChannel;
    params?: Record<string, string | number | undefined | null>;
    enabled?: boolean;
    onMessage: (payload: T) => void;
    extraEvents?: Record<string, (payload: any) => void>;
}

export function useRealtimeStream<T = any>({
    channel,
    params = {},
    enabled = true,
    onMessage,
    extraEvents,
}: UseRealtimeOptions<T>): {
    status: RealtimeStatus;
    isLive: boolean;
} {
    const pageProps = usePage().props as unknown as { realtime?: SharedRealtimeConfig | null };
    const rtConfig = pageProps?.realtime;
    const token = rtConfig?.token || '';
    const basePath = rtConfig?.path || '/v3rnet/realtime/stream';
    const localPort = rtConfig?.local_port || 3105;

    const [status, setStatus] = useState<RealtimeStatus>(() =>
        enabled && token ? 'connecting' : 'fallback'
    );

    const onMessageRef = useRef(onMessage);
    onMessageRef.current = onMessage;
    const extraEventsRef = useRef(extraEvents);
    extraEventsRef.current = extraEvents;

    // Stable serialized query string from params
    const paramsQuery = Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && String(v) !== '')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&');

    useEffect(() => {
        if (typeof window === 'undefined' || typeof EventSource === 'undefined' || !enabled || !token) {
            setStatus('fallback');
            return;
        }

        let disposed = false;
        let es: EventSource | null = null;
        let retryTimer: number | null = null;
        let triedDirectLocalPort = false;

        const buildUrl = (useDirectPort: boolean): string => {
            const qs = `channel=${encodeURIComponent(channel)}&token=${encodeURIComponent(token)}${
                paramsQuery ? `&${paramsQuery}` : ''
            }`;
            if (useDirectPort) {
                return `http://${window.location.hostname}:${localPort}/stream?${qs}`;
            }
            return `${basePath}?${qs}`;
        };

        const connect = (useDirectPort = false) => {
            if (disposed) return;

            try {
                if (es) {
                    es.close();
                    es = null;
                }
            } catch {}

            const streamUrl = buildUrl(useDirectPort);
            let opened = false;

            try {
                es = new EventSource(streamUrl);
            } catch {
                setStatus('fallback');
                return;
            }

            es.addEventListener('connected', () => {
                if (disposed) return;
                opened = true;
                setStatus('live');
            });

            es.addEventListener(channel, (ev: MessageEvent) => {
                if (disposed) return;
                opened = true;
                setStatus('live');
                try {
                    const parsed = JSON.parse(ev.data);
                    syncRealtimeChannelToNavStore(channel, parsed);
                    onMessageRef.current(parsed);
                } catch {
                    // Ignore malformed frame
                }
            });

            if (extraEventsRef.current) {
                for (const evtName of Object.keys(extraEventsRef.current)) {
                    es.addEventListener(evtName, (ev: MessageEvent) => {
                        if (disposed) return;
                        try {
                            const parsed = JSON.parse(ev.data);
                            extraEventsRef.current?.[evtName]?.(parsed);
                        } catch {}
                    });
                }
            }

            es.onerror = () => {
                if (disposed) return;
                try {
                    es?.close();
                } catch {}
                es = null;

                // On local HTTP dev without Nginx reverse proxy, seamlessly try direct port 3105 once
                const canTryDirect =
                    !opened &&
                    !useDirectPort &&
                    !triedDirectLocalPort &&
                    window.location.protocol === 'http:';

                if (canTryDirect) {
                    triedDirectLocalPort = true;
                    connect(true);
                    return;
                }

                // Switch to zero-error fallback mode & retry realtime.js quietly after backoff
                setStatus('fallback');
                if (retryTimer !== null) window.clearTimeout(retryTimer);
                retryTimer = window.setTimeout(() => {
                    if (!disposed) {
                        connect(useDirectPort);
                    }
                }, opened ? 4000 : 15000);
            };
        };

        connect(false);

        return () => {
            disposed = true;
            if (retryTimer !== null) window.clearTimeout(retryTimer);
            try {
                es?.close();
            } catch {}
        };
    }, [channel, token, basePath, localPort, enabled, paramsQuery]);

    return {
        status,
        isLive: status === 'live',
    };
}
