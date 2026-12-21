import { useEffect, useState } from 'react';
import { router, usePage } from '@inertiajs/react';
import { DEFAULT_USER_TIMEZONE, getStoredClientTimezone } from './timezone';

export interface NavCachedPage {
    component: string;
    props: Record<string, any>;
    updatedAt: number;
}

interface SharedOverlayState {
    notifications?: any;
    site_links?: any;
    account?: {
        is_banned?: boolean;
        ban_reason?: string | null;
        role?: string;
        is_admin?: boolean;
        name?: string;
    } | null;
}

interface SharedRealtimeConfig {
    token?: string;
    path?: string;
    local_port?: number;
}

type PageGlobMap = Record<string, () => Promise<any>>;

const liveNavPages = new Map<string, NavCachedPage>();
const resolvedComponentCache = new Map<string, any>();
let pageGlobRegistry: PageGlobMap | null = null;
let sharedOverlay: SharedOverlayState = {};
let routerHookInstalled = false;
let latestRealtimeConf: SharedRealtimeConfig | null = null;
let latestAuthUser: any = null;
let navStreamLive = false;
let chunksWarmedRoleKey = '';

const SHARED_PROP_KEYS = [
    'auth',
    'banned_notice',
    'notifications',
    'detected_lang',
    'site_links',
    'realtime',
    'ziggy',
] as const;

export function registerPageGlob(globMap: PageGlobMap): void {
    pageGlobRegistry = globMap;
}

export async function resolveCachedPageComponent(name: string): Promise<any> {
    if (resolvedComponentCache.has(name)) {
        return resolvedComponentCache.get(name);
    }
    const key = `./Pages/${name}.tsx`;
    const loader = pageGlobRegistry?.[key];
    if (!loader) {
        throw new Error(`Page not found: ${key}`);
    }
    const mod = await loader();
    resolvedComponentCache.set(name, mod);
    return mod;
}

export function warmupPageChunksForRole(isAdmin: boolean, role: string): void {
    if (typeof window === 'undefined' || !pageGlobRegistry) return;
    const roleKey = `${isAdmin ? 'adm' : 'usr'}:${role || 'user'}`;
    if (chunksWarmedRoleKey === roleKey) return;
    chunksWarmedRoleKey = roleKey;

    const targets: string[] = [
        'Dashboard',
        'Console/Index',
        'GetNumber/Index',
        'Ranges/Index',
        'Extractor/Index',
        'Leaderboard/Index',
        'Profile/Edit',
    ];

    if (isAdmin || role === 'vvip') {
        targets.push('PrefixTracker/Index');
    }
    if (isAdmin) {
        targets.push(
            'PrefixTracker/Analytics',
            'PrefixTracker/SuccessList',
            'Extractor/Archives',
            'Admin/Monitoring',
            'Users/Index',
            'Announcements/Index'
        );
    }

    // Stagger chunk preloads quietly so initial paint is never contended
    targets.forEach((compName, idx) => {
        setTimeout(() => {
            if (!resolvedComponentCache.has(compName)) {
                resolveCachedPageComponent(compName).catch(() => {});
            }
        }, 120 + idx * 45);
    });
}

export function updateNavPageStore(
    pageKey: string,
    component: string,
    props: Record<string, any>
): void {
    liveNavPages.set(pageKey, {
        component,
        props,
        updatedAt: Date.now(),
    });
}

export function patchExtractorJobInNavStore(jobState: any): void {
    updateNavPageStore('extractor', 'Extractor/Index', {
        initialJob: jobState,
    });
}

/**
 * Piggybacks live SSE updates from individual channels directly into the Instant Navigation RAM Store
 * so switching tabs reflects changes from 10ms ago immediately.
 */
export function syncRealtimeChannelToNavStore(channel: string, payload: any): void {
    if (!payload || typeof payload !== 'object') return;
    const now = Date.now();

    if (channel === 'otps' && Array.isArray(payload.queue)) {
        liveNavPages.set('get-number', {
            component: 'GetNumber/Index',
            props: { prefillRange: '', initialOtps: payload },
            updatedAt: now,
        });
        const dash = liveNavPages.get('dashboard');
        if (dash) {
            liveNavPages.set('dashboard', {
                ...dash,
                props: { ...dash.props, initialOtps: payload },
                updatedAt: now,
            });
        }
    } else if (channel === 'console' && payload.stats) {
        liveNavPages.set('console', {
            component: 'Console/Index',
            props: { initialConsole: payload },
            updatedAt: now,
        });
        const dash = liveNavPages.get('dashboard');
        if (dash) {
            liveNavPages.set('dashboard', {
                ...dash,
                props: { ...dash.props, initialConsole: payload },
                updatedAt: now,
            });
        }
    } else if (channel === 'prefix_tracker' && Array.isArray(payload.entries)) {
        liveNavPages.set('prefix-tracker', {
            component: 'PrefixTracker/Index',
            props: { initialTracker: payload },
            updatedAt: now,
        });
    } else if (channel === 'prefix_analytics' && Array.isArray(payload.patterns)) {
        liveNavPages.set('prefix-analytics', {
            component: 'PrefixTracker/Analytics',
            props: { initialAnalytics: payload, initialSearch: '' },
            updatedAt: now,
        });
    } else if (channel === 'prefix_success' && Array.isArray(payload.items)) {
        liveNavPages.set('prefix-success', {
            component: 'PrefixTracker/SuccessList',
            props: { initialSuccess: payload },
            updatedAt: now,
        });
    } else if (channel === 'monitoring' && payload.summary) {
        liveNavPages.set('monitoring', {
            component: 'Admin/Monitoring',
            props: { initialMonitoring: payload },
            updatedAt: now,
        });
    }
}

export function seedNavStoreFromInertiaPage(page: any): void {
    if (!page || typeof page !== 'object' || !page.props) return;
    const comp = String(page.component || '');
    const p = page.props as Record<string, any>;
    const now = Date.now();

    if (p.auth?.user) {
        latestAuthUser = p.auth.user;
    }
    if (p.realtime) {
        latestRealtimeConf = p.realtime;
    }
    if (p.notifications) {
        sharedOverlay.notifications = p.notifications;
    }
    if (p.site_links) {
        sharedOverlay.site_links = p.site_links;
    }

    if (comp === 'Dashboard') {
        if (p.initialConsole && p.initialOtps && p.initialLeaderboard) {
            liveNavPages.set('dashboard', {
                component: 'Dashboard',
                props: {
                    initialConsole: p.initialConsole,
                    initialOtps: p.initialOtps,
                    initialLeaderboard: p.initialLeaderboard,
                },
                updatedAt: now,
            });
        }
        if (p.initialConsole && !liveNavPages.has('console')) {
            liveNavPages.set('console', {
                component: 'Console/Index',
                props: { initialConsole: p.initialConsole },
                updatedAt: now,
            });
        }
        if (p.initialOtps && !liveNavPages.has('get-number')) {
            liveNavPages.set('get-number', {
                component: 'GetNumber/Index',
                props: { prefillRange: '', initialOtps: p.initialOtps },
                updatedAt: now,
            });
        }
    } else if (comp === 'Console/Index' && p.initialConsole) {
        liveNavPages.set('console', {
            component: 'Console/Index',
            props: { initialConsole: p.initialConsole },
            updatedAt: now,
        });
    } else if (comp === 'GetNumber/Index' && p.initialOtps) {
        liveNavPages.set('get-number', {
            component: 'GetNumber/Index',
            props: { prefillRange: '', initialOtps: p.initialOtps },
            updatedAt: now,
        });
    } else if (comp === 'Ranges/Index' && p.initialDirectory) {
        liveNavPages.set('ranges', {
            component: 'Ranges/Index',
            props: { initialDirectory: p.initialDirectory },
            updatedAt: now,
        });
    } else if (comp === 'PrefixTracker/Index' && p.initialTracker) {
        liveNavPages.set('prefix-tracker', {
            component: 'PrefixTracker/Index',
            props: { initialTracker: p.initialTracker },
            updatedAt: now,
        });
    } else if (comp === 'PrefixTracker/Analytics' && p.initialAnalytics) {
        liveNavPages.set('prefix-analytics', {
            component: 'PrefixTracker/Analytics',
            props: { initialAnalytics: p.initialAnalytics, initialSearch: '' },
            updatedAt: now,
        });
    } else if (comp === 'PrefixTracker/SuccessList' && p.initialSuccess) {
        liveNavPages.set('prefix-success', {
            component: 'PrefixTracker/SuccessList',
            props: { initialSuccess: p.initialSuccess },
            updatedAt: now,
        });
    } else if (comp === 'Extractor/Index') {
        liveNavPages.set('extractor', {
            component: 'Extractor/Index',
            props: { initialJob: p.initialJob ?? null },
            updatedAt: now,
        });
    } else if (comp === 'Extractor/Archives' && Array.isArray(p.files)) {
        liveNavPages.set('extractor-archives', {
            component: 'Extractor/Archives',
            props: {
                files: p.files,
                tz_meta: p.tz_meta,
                today_local: p.today_local,
            },
            updatedAt: now,
        });
    } else if (comp === 'Leaderboard/Index' && p.initialLeaderboard) {
        liveNavPages.set('leaderboard', {
            component: 'Leaderboard/Index',
            props: { initialLeaderboard: p.initialLeaderboard },
            updatedAt: now,
        });
    } else if (comp === 'Profile/Edit') {
        liveNavPages.set('profile', {
            component: 'Profile/Edit',
            props: {
                mustVerifyEmail: Boolean(p.mustVerifyEmail),
                status: p.status ?? null,
            },
            updatedAt: now,
        });
    } else if (comp === 'Admin/Monitoring' && p.initialMonitoring) {
        liveNavPages.set('monitoring', {
            component: 'Admin/Monitoring',
            props: { initialMonitoring: p.initialMonitoring },
            updatedAt: now,
        });
    } else if (comp === 'Users/Index' && Array.isArray(p.users)) {
        liveNavPages.set('users', {
            component: 'Users/Index',
            props: { users: p.users, stats: p.stats },
            updatedAt: now,
        });
    } else if (comp === 'Announcements/Index' && Array.isArray(p.messages)) {
        liveNavPages.set('announcements', {
            component: 'Announcements/Index',
            props: { messages: p.messages, stats: p.stats },
            updatedAt: now,
        });
    }
}

function pickSharedInertiaProps(currentProps: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {
        errors: {},
    };
    for (const k of SHARED_PROP_KEYS) {
        if (currentProps[k] !== undefined) {
            out[k] = currentProps[k];
        }
    }
    if (sharedOverlay.notifications !== undefined) {
        out.notifications = sharedOverlay.notifications;
    }
    if (sharedOverlay.site_links !== undefined) {
        out.site_links = sharedOverlay.site_links;
    }
    return out;
}

interface ResolvedInstantRoute {
    key: string;
    component: string;
    dynamicProps: Record<string, any>;
}

function resolveInstantRoute(url: URL, user: any): ResolvedInstantRoute | null {
    if (!user?.id) return null;
    const isAdmin = Boolean(user.is_admin);
    const role = String(user.role || 'user').toLowerCase();
    const cleanPath = url.pathname.replace(/\/+$/, '') || '/';

    switch (cleanPath) {
        case '/dashboard':
            return { key: 'dashboard', component: 'Dashboard', dynamicProps: {} };
        case '/console':
            return { key: 'console', component: 'Console/Index', dynamicProps: {} };
        case '/get-number': {
            // Custom historical date query falls back to server/API; normal & ?range= prefill swap in 0ms
            if (url.searchParams.get('date')) return null;
            return {
                key: 'get-number',
                component: 'GetNumber/Index',
                dynamicProps: {
                    prefillRange: url.searchParams.get('range') || '',
                },
            };
        }
        case '/ranges':
            return { key: 'ranges', component: 'Ranges/Index', dynamicProps: {} };
        case '/leaderboard': {
            const period = url.searchParams.get('period');
            if (period && period !== 'all') return null;
            return { key: 'leaderboard', component: 'Leaderboard/Index', dynamicProps: {} };
        }
        case '/extractor':
            return { key: 'extractor', component: 'Extractor/Index', dynamicProps: {} };
        case '/profile':
            return { key: 'profile', component: 'Profile/Edit', dynamicProps: {} };
        case '/prefix-tracker': {
            if (!isAdmin && role !== 'vvip') return null;
            if (url.searchParams.get('date')) return null;
            return { key: 'prefix-tracker', component: 'PrefixTracker/Index', dynamicProps: {} };
        }
        case '/prefix-analytics': {
            if (!isAdmin) return null;
            const days = url.searchParams.get('days');
            const svc = url.searchParams.get('service');
            if ((days && days !== '7') || (svc && svc.toUpperCase() !== 'ALL')) return null;
            return {
                key: 'prefix-analytics',
                component: 'PrefixTracker/Analytics',
                dynamicProps: {
                    initialSearch: url.searchParams.get('search') || '',
                },
            };
        }
        case '/list-success-prefix':
            if (!isAdmin) return null;
            return { key: 'prefix-success', component: 'PrefixTracker/SuccessList', dynamicProps: {} };
        case '/extractor-archives':
            if (!isAdmin) return null;
            return { key: 'extractor-archives', component: 'Extractor/Archives', dynamicProps: {} };
        case '/monitoring':
            if (!isAdmin) return null;
            return { key: 'monitoring', component: 'Admin/Monitoring', dynamicProps: {} };
        case '/users':
            if (!isAdmin) return null;
            return { key: 'users', component: 'Users/Index', dynamicProps: {} };
        case '/announcements':
            if (!isAdmin) return null;
            return { key: 'announcements', component: 'Announcements/Index', dynamicProps: {} };
        default:
            return null;
    }
}

function performZeroLagClientPush(
    cached: NavCachedPage,
    target: ResolvedInstantRoute,
    visit: any
): void {
    const targetRelativeUrl = visit.url.pathname + visit.url.search + visit.url.hash;
    const isSameUrl =
        typeof window !== 'undefined' &&
        window.location.pathname + window.location.search === visit.url.pathname + visit.url.search;

    const shouldReplace = Boolean(visit.replace || isSameUrl);
    const navMethod = shouldReplace ? router.replace.bind(router) : router.push.bind(router);

    navMethod({
        component: cached.component,
        url: targetRelativeUrl,
        preserveScroll: isSameUrl ? true : visit.preserveScroll ?? false,
        preserveState: isSameUrl ? true : visit.preserveState ?? false,
        props: ((currentProps: any) => ({
            ...pickSharedInertiaProps(currentProps || {}),
            ...cached.props,
            ...target.dynamicProps,
        })) as any,
    });
}

export function installInstantInertiaRouter(initialPage?: any): void {
    if (typeof window === 'undefined' || routerHookInstalled) return;
    routerHookInstalled = true;

    if (initialPage) {
        seedNavStoreFromInertiaPage(initialPage);
    }

    router.on('success', (event: any) => {
        const page = event?.detail?.page;
        if (page) {
            seedNavStoreFromInertiaPage(page);
        }
    });

    router.on('before', (event: any) => {
        const visit = event?.detail?.visit;
        if (!visit) return;

        // Only intercept full internal GET page navigations (never POST/PATCH/DELETE or partial reloads)
        if (String(visit.method || 'get').toLowerCase() !== 'get') return;
        if (visit.prefetch) return;
        if (
            (Array.isArray(visit.only) && visit.only.length > 0) ||
            (Array.isArray(visit.except) && visit.except.length > 0) ||
            (Array.isArray(visit.reset) && visit.reset.length > 0)
        ) {
            return;
        }
        if (visit.headers && visit.headers['X-Bypass-Realtime-Nav'] === '1') {
            return;
        }
        if (!visit.url || visit.url.origin !== window.location.origin) {
            return;
        }

        const target = resolveInstantRoute(visit.url, latestAuthUser);
        if (!target) return;

        const cached = liveNavPages.get(target.key);
        if (cached) {
            event.preventDefault();
            performZeroLagClientPush(cached, target, visit);
            return false;
        }

        // Fallback if clicked within the first 50ms before SSE nav_bundle finishes:
        // Fetch directly from Node.js realtime.js RAM (~5ms) instead of PHP-FPM session lock!
        const token = latestRealtimeConf?.token;
        if (token && navStreamLive) {
            event.preventDefault();
            const tz =
                getStoredClientTimezone() ||
                latestAuthUser?.timezone ||
                DEFAULT_USER_TIMEZONE;
            const navEndpoint = `/v3rnet/realtime/nav-page?page=${encodeURIComponent(
                target.key
            )}&tz=${encodeURIComponent(tz)}&token=${encodeURIComponent(token)}`;

            fetch(navEndpoint, { credentials: 'omit', cache: 'no-store' })
                .then((r) => (r.ok ? r.json() : Promise.reject(new Error('nav miss'))))
                .then((json) => {
                    if (json?.ok && json.page?.props) {
                        if (json.shared) {
                            sharedOverlay = { ...sharedOverlay, ...json.shared };
                        }
                        const entry: NavCachedPage = {
                            component: json.page.component || target.component,
                            props: json.page.props,
                            updatedAt: Date.now(),
                        };
                        liveNavPages.set(target.key, entry);
                        performZeroLagClientPush(entry, target, visit);
                    } else {
                        throw new Error('empty nav page');
                    }
                })
                .catch(() => {
                    router.visit(visit.url.toString(), {
                        method: 'get',
                        replace: visit.replace,
                        preserveScroll: visit.preserveScroll,
                        preserveState: visit.preserveState,
                        headers: {
                            ...(visit.headers || {}),
                            'X-Bypass-Realtime-Nav': '1',
                        },
                    });
                });
            return false;
        }
    });
}

/**
 * Persistent background SSE connection to realtime.js (channel=nav) mounted once in AuthenticatedLayout.
 * Keeps all authorized page props warm in browser RAM and pushes live ban/notification updates.
 */
export function useRealtimeNavEngine({
    onBanned,
}: {
    onBanned?: (reason?: string) => void;
} = {}): { isNavRealtimeLive: boolean } {
    const page = usePage();
    const props = page.props as any;
    const user = props?.auth?.user;
    const rtConfig = props?.realtime as SharedRealtimeConfig | undefined;
    const token = rtConfig?.token || '';
    const basePath = rtConfig?.path || '/v3rnet/realtime/stream';
    const localPort = rtConfig?.local_port || 3105;

    const [activeTz, setActiveTz] = useState<string>(
        () => getStoredClientTimezone() || user?.timezone || DEFAULT_USER_TIMEZONE
    );
    const [isLive, setIsLive] = useState<boolean>(navStreamLive);

    latestAuthUser = user || null;
    latestRealtimeConf = rtConfig || null;

    useEffect(() => {
        if (!user?.id) return;
        warmupPageChunksForRole(Boolean(user.is_admin), String(user.role || 'user').toLowerCase());
    }, [user?.id, user?.is_admin, user?.role]);

    useEffect(() => {
        const onTzChanged = (ev: Event) => {
            const nextTz = (ev as CustomEvent<{ tz?: string }>)?.detail?.tz;
            if (nextTz) {
                setActiveTz(nextTz);
            }
        };
        window.addEventListener('v3rnet:timezone-changed', onTzChanged);
        return () => window.removeEventListener('v3rnet:timezone-changed', onTzChanged);
    }, []);

    useEffect(() => {
        if (
            typeof window === 'undefined' ||
            typeof EventSource === 'undefined' ||
            !user?.id ||
            !token
        ) {
            navStreamLive = false;
            setIsLive(false);
            return;
        }

        let disposed = false;
        let es: EventSource | null = null;
        let retryTimer: number | null = null;
        let triedDirectLocalPort = false;

        const applyIncomingNavPayload = (data: any) => {
            if (!data || typeof data !== 'object') return;
            const now = Date.now();

            if (data.pages && typeof data.pages === 'object') {
                for (const [pKey, pObj] of Object.entries<any>(data.pages)) {
                    if (!pObj || !pObj.props) continue;
                    // Preserve active client-side scrape job if user is actively scraping in Extractor
                    if (pKey === 'extractor') {
                        const prevExt = liveNavPages.get('extractor');
                        if (prevExt?.props?.initialJob) {
                            continue;
                        }
                    }
                    liveNavPages.set(pKey, {
                        component: pObj.component,
                        props: pObj.props,
                        updatedAt: now,
                    });
                }
            }

            if (data.shared && typeof data.shared === 'object') {
                if (data.shared.notifications) {
                    sharedOverlay.notifications = data.shared.notifications;
                    try {
                        router.replaceProp('notifications', data.shared.notifications);
                    } catch {}
                }
                if (data.shared.site_links) {
                    sharedOverlay.site_links = data.shared.site_links;
                    try {
                        router.replaceProp('site_links', data.shared.site_links);
                    } catch {}
                }
                if (data.shared.account) {
                    sharedOverlay.account = data.shared.account;
                    if (data.shared.account.is_banned && onBanned) {
                        onBanned(data.shared.account.ban_reason || undefined);
                    }
                }
            }
        };

        const buildUrl = (useDirectPort: boolean): string => {
            const qs = `channel=nav&token=${encodeURIComponent(token)}&tz=${encodeURIComponent(
                activeTz
            )}`;
            if (useDirectPort) {
                return `http://${window.location.hostname}:${localPort}/stream?${qs}`;
            }
            return `${basePath}?${qs}`;
        };

        const connect = (useDirectPort = false) => {
            if (disposed) return;
            try {
                es?.close();
            } catch {}

            try {
                es = new EventSource(buildUrl(useDirectPort));
            } catch {
                navStreamLive = false;
                setIsLive(false);
                return;
            }

            es.addEventListener('connected', () => {
                if (disposed) return;
                navStreamLive = true;
                setIsLive(true);
            });

            es.addEventListener('nav_bundle', (ev: MessageEvent) => {
                if (disposed) return;
                navStreamLive = true;
                setIsLive(true);
                try {
                    applyIncomingNavPayload(JSON.parse(ev.data));
                } catch {}
            });

            es.addEventListener('nav_patch', (ev: MessageEvent) => {
                if (disposed) return;
                navStreamLive = true;
                setIsLive(true);
                try {
                    applyIncomingNavPayload(JSON.parse(ev.data));
                } catch {}
            });

            es.onerror = () => {
                if (disposed) return;
                try {
                    es?.close();
                } catch {}
                es = null;
                navStreamLive = false;
                setIsLive(false);

                const isLocalHttp =
                    window.location.protocol === 'http:' &&
                    (window.location.hostname === '127.0.0.1' ||
                        window.location.hostname === 'localhost');

                if (!useDirectPort && !triedDirectLocalPort && isLocalHttp) {
                    triedDirectLocalPort = true;
                    retryTimer = window.setTimeout(() => connect(true), 250);
                    return;
                }

                retryTimer = window.setTimeout(() => connect(useDirectPort), 4000);
            };
        };

        connect(false);

        return () => {
            disposed = true;
            if (retryTimer !== null) {
                window.clearTimeout(retryTimer);
            }
            try {
                es?.close();
            } catch {}
        };
    }, [user?.id, token, basePath, localPort, activeTz]);

    return { isNavRealtimeLive: isLive };
}
