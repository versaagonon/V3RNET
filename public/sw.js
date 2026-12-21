/* V3RNET Service Worker — Real-Time Safe PWA Engine */
const SHELL_CACHE = 'v3rnet-shell-v7';
const STATIC_CACHE = 'v3rnet-static-v7';
const OFFLINE_URL = '/offline.html';

const PRECACHE_URLS = [
    OFFLINE_URL,
    '/manifest.json',
    '/favicon.ico',
    '/images/logo.png',
    '/icons/pwa-192x192.png',
    '/icons/pwa-512x512.png',
    '/icons/pwa-maskable-192x192.png',
    '/icons/pwa-maskable-512x512.png',
    '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches
            .open(SHELL_CACHE)
            .then((cache) =>
                Promise.allSettled(
                    PRECACHE_URLS.map((url) =>
                        cache.add(new Request(url, { cache: 'reload' }))
                    )
                )
            )
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((k) => k !== SHELL_CACHE && k !== STATIC_CACHE)
                        .map((k) => caches.delete(k))
                )
            )
            .then(() => self.clients.claim())
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', (event) => {
    const req = event.request;

    // Never intercept mutations
    if (req.method !== 'GET') {
        return;
    }

    const url = new URL(req.url);
    const sameOrigin = url.origin === self.location.origin;
    const isFontOrigin =
        url.hostname === 'fonts.googleapis.com' ||
        url.hostname === 'fonts.gstatic.com';

    if (!sameOrigin && !isFontOrigin) {
        return;
    }

    // Never cache live OTP/Tracker APIs, realtime SSE streams, Inertia JSON payloads, or auth endpoints
    if (sameOrigin) {
        if (
            url.pathname.startsWith('/v3rnet/api/') ||
            url.pathname.startsWith('/v3rnet/realtime/') ||
            url.pathname.startsWith('/sanctum/') ||
            url.pathname.startsWith('/login') ||
            url.pathname.startsWith('/logout') ||
            url.pathname.startsWith('/password') ||
            req.headers.get('X-Inertia') ||
            (req.headers.get('Accept') || '').includes('application/json')
        ) {
            return;
        }
    }

    // 1. Cache-First for content-hashed Vite assets and static PWA icons
    if (
        sameOrigin &&
        (url.pathname.startsWith('/build/assets/') || url.pathname.startsWith('/icons/'))
    ) {
        event.respondWith(
            caches.match(req).then((cached) => {
                if (cached) {
                    return cached;
                }
                return fetch(req).then((networkResp) => {
                    if (networkResp && networkResp.status === 200) {
                        const clone = networkResp.clone();
                        caches.open(STATIC_CACHE).then((c) => c.put(req, clone));
                    }
                    return networkResp;
                });
            })
        );
        return;
    }

    // 2. Stale-While-Revalidate for brand images and web fonts
    if ((sameOrigin && url.pathname.startsWith('/images/')) || isFontOrigin) {
        event.respondWith(
            caches.match(req).then((cached) => {
                const networkPromise = fetch(req)
                    .then((networkResp) => {
                        if (networkResp && (networkResp.status === 200 || networkResp.type === 'opaque')) {
                            const clone = networkResp.clone();
                            caches.open(STATIC_CACHE).then((c) => c.put(req, clone));
                        }
                        return networkResp;
                    })
                    .catch(() => cached);

                return cached || networkPromise;
            })
        );
        return;
    }

    // 3. Network-First with offline shell fallback for top-level HTML navigations
    if (req.mode === 'navigate') {
        event.respondWith(
            fetch(req).catch(async () => {
                const offlineCached = await caches.match(OFFLINE_URL);
                return (
                    offlineCached ||
                    new Response('V3RNET Offline — Check network connection.', {
                        status: 503,
                        headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
                    })
                );
            })
        );
    }
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const targetUrl = (event.notification.data && event.notification.data.url) || '/get-number';

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if (client.url.includes('/get-number') && 'focus' in client) {
                    return client.focus();
                }
            }
            for (const client of clientList) {
                if ('focus' in client) {
                    return client.focus();
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(targetUrl);
            }
            return undefined;
        })
    );
});
