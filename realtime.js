#!/usr/bin/env node
/**
 * V3RNET Real-Time SSE Push Engine (realtime.js)
 * ------------------------------------------------
 * Pure Node.js 20+ zero-dependency real-time push server for:
 *   1. Monitoring Akses (/monitoring)         [Admin Only - Instant Event + Live Radar]
 *   2. Ambil Nomor & Live OTP (/get-number)   [Per-User Isolated Stream]
 *   3. Prefix Tracker (/prefix-tracker)       [Admin & VVIP]
 *   4. Pola Jam OTP / PROB (/prefix-analytics)[Admin Only]
 *   5. Konsol Live (/console)                 [All Authenticated Users]
 *
 * Run with PM2:
 *   pm2 start /var/www/V3RNET/realtime.js --name v3rnet-realtime
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const BASE_DIR = path.dirname(__filename);
const FRAME_PREFIX = '\x02JSON:';

/**
 * Parse .env file safely without external dotenv dependency.
 */
function loadDotEnv(envPath) {
    const out = {};
    if (!fs.existsSync(envPath)) return out;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
        ) {
            val = val.slice(1, -1);
        }
        out[key] = val;
    }
    return out;
}

const fileEnv = loadDotEnv(path.join(BASE_DIR, '.env'));
const getConf = (key, fallback = '') => process.env[key] ?? fileEnv[key] ?? fallback;

const PORT = Number(getConf('REALTIME_PORT', '3105')) || 3105;
const HOST = String(getConf('REALTIME_HOST', '127.0.0.1')).trim() || '127.0.0.1';
const PHP_BIN = String(getConf('PHP_BIN', 'php')).trim() || 'php';

function resolveRawAppKey() {
    const raw = String(getConf('APP_KEY', '')).trim();
    if (raw.startsWith('base64:')) {
        const buf = Buffer.from(raw.slice(7), 'base64');
        if (buf.length > 0) return buf;
    }
    return Buffer.from(raw || 'v3rnet-fallback-key', 'utf8');
}

const RAW_APP_KEY = resolveRawAppKey();

/**
 * Statelessly verifies HMAC-SHA256 token issued by App\Support\RealtimeBridge::issueToken().
 */
function verifyRealtimeToken(tokenStr) {
    if (!tokenStr || typeof tokenStr !== 'string') return null;
    const dot = tokenStr.indexOf('.');
    if (dot <= 0) return null;

    const b64 = tokenStr.slice(0, dot);
    const sigHex = tokenStr.slice(dot + 1);
    if (sigHex.length !== 64) return null;

    const expectedHex = crypto.createHmac('sha256', RAW_APP_KEY).update(b64).digest('hex');
    try {
        const a = Buffer.from(sigHex, 'hex');
        const b = Buffer.from(expectedHex, 'hex');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            return null;
        }
    } catch {
        return null;
    }

    try {
        const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
        const jsonStr = Buffer.from(norm, 'base64').toString('utf8');
        const payload = JSON.parse(jsonStr);
        if (!payload || typeof payload.uid !== 'number') return null;
        const nowSec = Math.floor(Date.now() / 1000);
        if (typeof payload.exp === 'number' && payload.exp < nowSec) {
            return null;
        }
        return {
            uid: payload.uid,
            role: String(payload.role || 'user').toLowerCase(),
            adm: Boolean(payload.adm),
            tz: String(payload.tz || 'Asia/Jakarta'),
        };
    } catch {
        return null;
    }
}

function verifyInternalSignature(rawBody, sigHex) {
    if (!sigHex || sigHex.length !== 64) return false;
    const expectedHex = crypto.createHmac('sha256', RAW_APP_KEY).update(rawBody).digest('hex');
    try {
        const a = Buffer.from(sigHex, 'hex');
        const b = Buffer.from(expectedHex, 'hex');
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

function sha1Json(obj) {
    return crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex');
}

/**
 * Supervised Persistent Warm Laravel Worker (php artisan v3rnet:realtime-worker).
 */
class WarmArtisanWorker {
    constructor() {
        this.proc = null;
        this.ready = false;
        this.shuttingDown = false;
        this.seq = 0;
        this.pending = new Map();
        this.queue = Promise.resolve();
        this.respawnTimer = null;
        this.needsRecycle = false;
    }

    start() {
        if (this.shuttingDown || this.proc) return;

        const artisanPath = path.join(BASE_DIR, 'artisan');
        const child = spawn(PHP_BIN, [artisanPath, 'v3rnet:realtime-worker'], {
            cwd: BASE_DIR,
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env },
        });

        this.proc = child;
        this.ready = false;
        this.needsRecycle = false;

        const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
        rl.on('line', (line) => {
            const idx = line.indexOf(FRAME_PREFIX);
            if (idx === -1) return;
            const jsonPart = line.slice(idx + FRAME_PREFIX.length);
            try {
                const msg = JSON.parse(jsonPart);
                if (msg && msg.ready) {
                    this.ready = true;
                    console.log(`[realtime.js] Warm Laravel worker ready (PID ${msg.pid})`);
                    return;
                }
                if (msg && msg.id !== undefined && this.pending.has(msg.id)) {
                    const entry = this.pending.get(msg.id);
                    this.pending.delete(msg.id);
                    clearTimeout(entry.timer);
                    if (msg.recycle) {
                        this.needsRecycle = true;
                    }
                    entry.resolve(msg);
                }
            } catch (err) {
                console.error('[realtime.js] Worker JSON parse error:', err.message);
            }
        });

        child.stderr.on('data', (chunk) => {
            const txt = chunk.toString('utf8').trim();
            if (txt) {
                console.error('[realtime.js][worker-stderr]', txt.slice(0, 400));
            }
        });

        child.on('exit', (code, signal) => {
            this.proc = null;
            this.ready = false;
            for (const [, entry] of this.pending) {
                clearTimeout(entry.timer);
                entry.reject(new Error(`Worker exited (code=${code}, sig=${signal})`));
            }
            this.pending.clear();

            if (!this.shuttingDown) {
                clearTimeout(this.respawnTimer);
                this.respawnTimer = setTimeout(() => this.start(), 600);
            }
        });
    }

    call(op, payload = {}, timeoutMs = 14000) {
        this.queue = this.queue
            .catch(() => {})
            .then(() => this._sendRaw(op, payload, timeoutMs));
        return this.queue;
    }

    _sendRaw(op, payload, timeoutMs) {
        return new Promise((resolve, reject) => {
            if (this.shuttingDown) {
                return reject(new Error('Shutting down'));
            }
            if (!this.proc || !this.proc.stdin.writable) {
                this.start();
                return reject(new Error('Worker starting'));
            }

            const id = ++this.seq;
            const timer = setTimeout(() => {
                if (this.pending.has(id)) {
                    this.pending.delete(id);
                    reject(new Error(`Worker op '${op}' timed out after ${timeoutMs}ms`));
                    // Force restart hung worker
                    try {
                        this.proc?.kill('SIGKILL');
                    } catch {}
                }
            }, timeoutMs);

            this.pending.set(id, { resolve, reject, timer });
            const line = JSON.stringify({ id, op, ...payload }) + '\n';
            this.proc.stdin.write(line, 'utf8', (err) => {
                if (err) {
                    clearTimeout(timer);
                    this.pending.delete(id);
                    reject(err);
                }
            });
        }).finally(() => {
            if (this.needsRecycle && this.pending.size === 0 && this.proc && !this.shuttingDown) {
                this.needsRecycle = false;
                try {
                    this.proc.stdin.write(JSON.stringify({ id: 0, op: 'shutdown' }) + '\n');
                } catch {}
            }
        });
    }

    shutdown() {
        this.shuttingDown = true;
        clearTimeout(this.respawnTimer);
        if (this.proc) {
            try {
                this.proc.stdin.write(JSON.stringify({ id: 0, op: 'shutdown' }) + '\n');
                this.proc.kill('SIGTERM');
            } catch {}
        }
    }
}

const worker = new WarmArtisanWorker();
worker.start();

/**
 * Active SSE Clients Registry
 * Map<clientId, ClientSession>
 */
let nextClientId = 1;
const clients = new Map();
const lastHashes = new Map();

/**
 * In-Memory Warm Page Props Store (0ms Navigation Engine)
 * Keeps pre-built Inertia page props warm in Node.js RAM so switching pages has 0ms latency.
 */
const navRamStore = {
    console: null,
    ranges: null,
    leaderboard: null,
    siteLinks: null,
    trackerByTz: new Map(),
    analyticsByTz: new Map(),
    monitoringByTz: new Map(),
    archivesByTz: new Map(),
    usersAdmin: null,
    announcementsAdmin: null,
    perUser: new Map(), // `${uid}|${tz}` -> { otps, notifications, account, ts }
};

function buildUserLeaderboardFromRam(lbRaw, user, limit = 20) {
    if (!lbRaw || !Array.isArray(lbRaw.ranked)) return null;
    const entries = [];
    let meEntry = null;

    for (let i = 0; i < lbRaw.ranked.length; i++) {
        const src = lbRaw.ranked[i];
        const isMe = src.id === user.uid;
        if (i < limit || isMe) {
            const item = { ...src, is_me: isMe };
            if (isMe) meEntry = item;
            if (i < limit) entries.push(item);
        }
    }

    if (!meEntry && !user.adm && user.role !== 'admin') {
        meEntry = {
            id: user.uid,
            rank: lbRaw.ranked.length + 1,
            name: 'You',
            avatar_url: null,
            role: user.role || 'user',
            total_hits: 0,
            total_numbers: 0,
            hit_rate: 0,
            is_me: true,
        };
    }

    return {
        period: lbRaw.period || 'all',
        total_participants: lbRaw.total_participants ?? lbRaw.ranked.length,
        entries,
        me: meEntry,
        generated_at: lbRaw.generated_at,
    };
}

function assembleUserNavSnapshot(user, tz) {
    const uEntry = navRamStore.perUser.get(`${user.uid}|${tz}`) || null;
    const otps = uEntry?.otps || null;
    const pages = {};

    if (navRamStore.console && otps && navRamStore.leaderboard) {
        pages['dashboard'] = {
            component: 'Dashboard',
            props: {
                initialConsole: navRamStore.console,
                initialOtps: otps,
                initialLeaderboard: buildUserLeaderboardFromRam(navRamStore.leaderboard, user, 5),
            },
        };
    }
    if (navRamStore.console) {
        pages['console'] = {
            component: 'Console/Index',
            props: { initialConsole: navRamStore.console },
        };
    }
    if (otps) {
        pages['get-number'] = {
            component: 'GetNumber/Index',
            props: { prefillRange: '', initialOtps: otps },
        };
    }
    if (navRamStore.ranges) {
        pages['ranges'] = {
            component: 'Ranges/Index',
            props: { initialDirectory: navRamStore.ranges },
        };
    }
    if (navRamStore.leaderboard) {
        pages['leaderboard'] = {
            component: 'Leaderboard/Index',
            props: {
                initialLeaderboard: buildUserLeaderboardFromRam(navRamStore.leaderboard, user, 20),
            },
        };
    }

    pages['extractor'] = {
        component: 'Extractor/Index',
        props: { initialJob: null },
    };
    pages['profile'] = {
        component: 'Profile/Edit',
        props: { mustVerifyEmail: false, status: null },
    };

    if (user.adm || user.role === 'vvip') {
        const trk = navRamStore.trackerByTz.get(tz);
        if (trk) {
            pages['prefix-tracker'] = {
                component: 'PrefixTracker/Index',
                props: { initialTracker: trk },
            };
        }
    }

    if (user.adm) {
        const ana = navRamStore.analyticsByTz.get(tz);
        if (ana) {
            pages['prefix-analytics'] = {
                component: 'PrefixTracker/Analytics',
                props: { initialAnalytics: ana, initialSearch: '' },
            };
        }
        const arch = navRamStore.archivesByTz.get(tz);
        if (arch) {
            pages['extractor-archives'] = {
                component: 'Extractor/Archives',
                props: arch,
            };
        }
        const mon = navRamStore.monitoringByTz.get(tz);
        if (mon) {
            pages['monitoring'] = {
                component: 'Admin/Monitoring',
                props: { initialMonitoring: mon },
            };
        }
        if (navRamStore.usersAdmin) {
            pages['users'] = {
                component: 'Users/Index',
                props: navRamStore.usersAdmin,
            };
        }
        if (navRamStore.announcementsAdmin) {
            pages['announcements'] = {
                component: 'Announcements/Index',
                props: navRamStore.announcementsAdmin,
            };
        }
    }

    const shared = {
        notifications: uEntry?.notifications || undefined,
        site_links: navRamStore.siteLinks || undefined,
        account: uEntry?.account || undefined,
    };

    return { pages, shared };
}

function sendSse(res, eventName, dataObj) {
    if (res.writableEnded || res.destroyed) return false;
    try {
        const payload = JSON.stringify(dataObj);
        res.write(`event: ${eventName}\ndata: ${payload}\n\n`);
        return true;
    } catch {
        return false;
    }
}

function getClientsByChannel(channel) {
    const out = [];
    for (const c of clients.values()) {
        if (c.channel === channel && !c.res.writableEnded && !c.res.destroyed) {
            out.push(c);
        }
    }
    return out;
}

// --- Channel Push Routines ---

let monitoringBusy = false;
let monitoringDebounce = null;
async function pushMonitoringChannel(forceAll = false) {
    const subs = getClientsByChannel('monitoring');
    if (subs.length === 0 || monitoringBusy) return;
    monitoringBusy = true;

    try {
        const specsMap = new Map();
        for (const c of subs) {
            const key = `${c.params.tz}|${c.params.category}`;
            if (!specsMap.has(key)) {
                specsMap.set(key, { key, tz: c.params.tz, category: c.params.category });
            }
        }

        const res = await worker.call('monitoring', { specs: Array.from(specsMap.values()) });
        if (!res?.ok || !res.data) return;

        for (const c of subs) {
            const key = `${c.params.tz}|${c.params.category}`;
            const snap = res.data[key];
            if (!snap) continue;
            if (c.params.category === 'all') {
                navRamStore.monitoringByTz.set(c.params.tz, snap);
            }

            // Hash meaningful fields (exclude now_local clock so we push immediately on real changes, and every ~8s for clock)
            const coreHash = sha1Json({
                s: snap.summary,
                u: snap.users,
                w: snap.whitelisted_users,
                b: snap.banned_users,
                l: snap.logs?.[0]?.id,
            });
            if (forceAll || !c.sentInitial || c.lastHash !== coreHash || Date.now() - c.lastSentAt >= 7500) {
                c.lastHash = coreHash;
                c.lastSentAt = Date.now();
                c.sentInitial = true;
                sendSse(c.res, 'monitoring', snap);
            }
        }
    } catch (err) {
        // Keep silent during worker warm-up
    } finally {
        monitoringBusy = false;
    }
}

function scheduleInstantMonitoringPush() {
    if (getClientsByChannel('monitoring').length === 0) return;
    clearTimeout(monitoringDebounce);
    monitoringDebounce = setTimeout(() => {
        pushMonitoringChannel(true);
    }, 180);
}

let otpsBusy = false;
async function pushOtpsChannel(targetUid = null, forceSend = false) {
    let subs = getClientsByChannel('otps');
    if (targetUid !== null) {
        const filtered = subs.filter((c) => c.user.uid === targetUid);
        if (filtered.length > 0) subs = filtered;
    }
    if (subs.length === 0 || otpsBusy) return;
    otpsBusy = true;

    try {
        const specsMap = new Map();
        for (const c of subs) {
            const key = `${c.user.uid}|${c.params.date || ''}|${c.params.tz}`;
            if (!specsMap.has(key)) {
                specsMap.set(key, {
                    key,
                    uid: c.user.uid,
                    date: c.params.date || null,
                    tz: c.params.tz,
                    adm: c.user.adm,
                });
            }
        }

        const res = await worker.call('otps', { users: Array.from(specsMap.values()) });
        if (!res?.ok || !res.data) return;

        for (const c of subs) {
            const key = `${c.user.uid}|${c.params.date || ''}|${c.params.tz}`;
            const snap = res.data[key];
            if (!snap) continue;
            if (!c.params.date) {
                const existing = navRamStore.perUser.get(`${c.user.uid}|${c.params.tz}`);
                if (existing) {
                    existing.otps = snap;
                    existing.ts = Date.now();
                }
            }

            const coreHash = sha1Json({
                q: snap.queue,
                o: snap.otps,
                a: snap.archive?.selected_date,
            });

            if (forceSend || !c.sentInitial || c.lastHash !== coreHash) {
                c.lastHash = coreHash;
                c.lastSentAt = Date.now();
                c.sentInitial = true;
                sendSse(c.res, 'otps', snap);
            } else if (Date.now() - c.lastSentAt >= 6000) {
                c.lastSentAt = Date.now();
                sendSse(c.res, 'otps_tick', { fetched_at: snap.fetched_at });
            }
        }
    } catch {
        // Ignore transient worker cycle error
    } finally {
        otpsBusy = false;
    }
}

let consoleBusy = false;
async function pushConsoleChannel(forceAll = false) {
    const subs = getClientsByChannel('console');
    if (subs.length === 0 || consoleBusy) return;
    consoleBusy = true;

    try {
        const res = await worker.call('console');
        if (!res?.ok || !res.data) return;

        const snap = res.data;
        navRamStore.console = snap;
        const coreHash = sha1Json({
            stats: snap.stats,
            top: snap.top_apps,
            firstId: snap.live_feed?.[0]?.id,
            len: snap.live_feed?.length,
        });

        for (const c of subs) {
            if (forceAll || !c.sentInitial || c.lastHash !== coreHash || Date.now() - c.lastSentAt >= 8000) {
                c.lastHash = coreHash;
                c.lastSentAt = Date.now();
                c.sentInitial = true;
                sendSse(c.res, 'console', snap);
            }
        }
    } catch {
    } finally {
        consoleBusy = false;
    }
}

let trackerBusy = false;
async function pushPrefixTrackerChannel(forceAll = false) {
    const subs = getClientsByChannel('prefix_tracker');
    if (trackerBusy) return;

    // Even when 0 tabs are open, keep background tracker DB synced every 15s!
    if (subs.length === 0) {
        const lastBg = lastHashes.get('__bg_tracker_sync__') || 0;
        if (Date.now() - lastBg >= 15000) {
            lastHashes.set('__bg_tracker_sync__', Date.now());
            trackerBusy = true;
            try {
                await worker.call('prefix_tracker', { sync: true, specs: [] });
            } catch {
            } finally {
                trackerBusy = false;
            }
        }
        return;
    }

    trackerBusy = true;
    try {
        const specsMap = new Map();
        for (const c of subs) {
            const key = `${c.params.date || 'today'}|${c.params.tz}`;
            if (!specsMap.has(key)) {
                specsMap.set(key, { key, date: c.params.date || 'today', tz: c.params.tz });
            }
        }

        const res = await worker.call('prefix_tracker', {
            sync: true,
            specs: Array.from(specsMap.values()),
        });
        if (!res?.ok || !res.data) return;

        for (const c of subs) {
            const key = `${c.params.date || 'today'}|${c.params.tz}`;
            const snap = res.data[key];
            if (!snap) continue;
            if (!c.params.date || c.params.date === 'today') {
                navRamStore.trackerByTz.set(c.params.tz, snap);
            }

            const coreHash = sha1Json({
                cycle: snap.engine?.cycle_count,
                sum: snap.summary,
                first: snap.entries?.[0]?.last_detected_at,
                cnt: snap.entries?.length,
            });

            if (forceAll || !c.sentInitial || c.lastHash !== coreHash || Date.now() - c.lastSentAt >= 5000) {
                c.lastHash = coreHash;
                c.lastSentAt = Date.now();
                c.sentInitial = true;
                sendSse(c.res, 'prefix_tracker', snap);
            }
        }
    } catch {
    } finally {
        trackerBusy = false;
    }
}

let analyticsBusy = false;
async function pushPrefixAnalyticsChannel(forceAll = false) {
    const subs = getClientsByChannel('prefix_analytics');
    if (subs.length === 0 || analyticsBusy) return;
    analyticsBusy = true;

    try {
        const specsMap = new Map();
        for (const c of subs) {
            const key = `${c.params.days}|${c.params.service}|${c.params.tz}`;
            if (!specsMap.has(key)) {
                specsMap.set(key, {
                    key,
                    days: c.params.days,
                    service: c.params.service,
                    tz: c.params.tz,
                });
            }
        }

        const res = await worker.call('prefix_analytics', {
            sync: getClientsByChannel('prefix_tracker').length === 0,
            specs: Array.from(specsMap.values()),
        });
        if (!res?.ok || !res.data) return;

        for (const c of subs) {
            const key = `${c.params.days}|${c.params.service}|${c.params.tz}`;
            const snap = res.data[key];
            if (!snap) continue;
            if (c.params.days === 7 && c.params.service === 'ALL') {
                navRamStore.analyticsByTz.set(c.params.tz, snap);
            }

            const coreHash = sha1Json({
                hr: snap.current_hour_wib,
                sum: snap.summary,
                top: snap.patterns?.[0]?.last_hit_at,
                cnt: snap.patterns?.length,
            });

            if (forceAll || !c.sentInitial || c.lastHash !== coreHash || Date.now() - c.lastSentAt >= 5000) {
                c.lastHash = coreHash;
                c.lastSentAt = Date.now();
                c.sentInitial = true;
                sendSse(c.res, 'prefix_analytics', snap);
            }
        }
    } catch {
    } finally {
        analyticsBusy = false;
    }
}

let navBusy = false;
let navPendingRerun = false;
async function refreshNavRamAndPush({
    scopes = ['all'],
    targetUid = null,
    refreshUsers = true,
    forceTzs = [],
    forceAdminUid = 0,
    forceIncludeAdmin = false,
    forceIncludeVvip = false,
} = {}) {
    const subs = getClientsByChannel('nav');
    if (subs.length === 0 && forceTzs.length === 0) return;
    if (navBusy) {
        navPendingRerun = true;
        return;
    }
    navBusy = true;

    try {
        const tzSet = new Set(forceTzs);
        let includeVvip = forceIncludeVvip;
        let includeAdmin = forceIncludeAdmin;
        let adminUid = forceAdminUid;

        for (const c of subs) {
            tzSet.add(c.params.tz);
            if (c.user.role === 'vvip') includeVvip = true;
            if (c.user.adm) {
                includeAdmin = true;
                if (!adminUid) adminUid = c.user.uid;
            }
        }

        if (scopes && scopes.length > 0) {
            const effectiveScopes =
                !navRamStore.console || !navRamStore.ranges ? ['all'] : scopes;
            const gRes = await worker.call('nav_global', {
                scopes: effectiveScopes,
                tzs: Array.from(tzSet),
                include_vvip: includeVvip,
                include_admin: includeAdmin,
                admin_uid: adminUid,
            });
            if (gRes?.ok && gRes.data) {
                const d = gRes.data;
                if (d.console) navRamStore.console = d.console;
                if (d.ranges) navRamStore.ranges = d.ranges;
                if (d.leaderboard) navRamStore.leaderboard = d.leaderboard;
                if (d.site_links) navRamStore.siteLinks = d.site_links;
                if (d.tracker_by_tz) {
                    for (const [z, v] of Object.entries(d.tracker_by_tz)) {
                        navRamStore.trackerByTz.set(z, v);
                    }
                }
                if (d.analytics_by_tz) {
                    for (const [z, v] of Object.entries(d.analytics_by_tz)) {
                        navRamStore.analyticsByTz.set(z, v);
                    }
                }
                if (d.monitoring_by_tz) {
                    for (const [z, v] of Object.entries(d.monitoring_by_tz)) {
                        navRamStore.monitoringByTz.set(z, v);
                    }
                }
                if (d.archives_by_tz) {
                    for (const [z, v] of Object.entries(d.archives_by_tz)) {
                        navRamStore.archivesByTz.set(z, v);
                    }
                }
                if (d.users_admin) navRamStore.usersAdmin = d.users_admin;
                if (d.announcements_admin) navRamStore.announcementsAdmin = d.announcements_admin;
            }
        }

        if (refreshUsers && subs.length > 0) {
            const userSpecsMap = new Map();
            for (const c of subs) {
                if (targetUid !== null && c.user.uid !== targetUid && c.sentInitial) {
                    continue;
                }
                const uKey = `${c.user.uid}|${c.params.tz}`;
                if (!userSpecsMap.has(uKey)) {
                    userSpecsMap.set(uKey, {
                        key: uKey,
                        uid: c.user.uid,
                        tz: c.params.tz,
                        adm: c.user.adm,
                    });
                }
            }

            if (userSpecsMap.size > 0) {
                const uRes = await worker.call('nav_user', {
                    users: Array.from(userSpecsMap.values()),
                });
                if (uRes?.ok && uRes.data) {
                    for (const [uKey, val] of Object.entries(uRes.data)) {
                        navRamStore.perUser.set(uKey, { ...val, ts: Date.now() });
                    }
                }
            }
        }

        // Push full initial bundle or smart delta patch to each connected nav client
        for (const c of subs) {
            if (targetUid !== null && c.user.uid !== targetUid && c.sentInitial) {
                continue;
            }
            const { pages, shared } = assembleUserNavSnapshot(c.user, c.params.tz);
            if (!c.pageHashes) c.pageHashes = new Map();

            if (!c.sentInitial) {
                for (const [pKey, pVal] of Object.entries(pages)) {
                    c.pageHashes.set(pKey, sha1Json(pVal.props));
                }
                c.sharedHash = sha1Json(shared);
                c.sentInitial = true;
                c.lastSentAt = Date.now();
                sendSse(c.res, 'nav_bundle', { pages, shared, ts: Date.now() });
            } else {
                const changedPages = {};
                let hasChanges = false;
                for (const [pKey, pVal] of Object.entries(pages)) {
                    const h = sha1Json(pVal.props);
                    if (c.pageHashes.get(pKey) !== h) {
                        c.pageHashes.set(pKey, h);
                        changedPages[pKey] = pVal;
                        hasChanges = true;
                    }
                }
                const sHash = sha1Json(shared);
                const sharedChanged = c.sharedHash !== sHash;
                if (sharedChanged) {
                    c.sharedHash = sHash;
                }
                if (hasChanges || sharedChanged) {
                    c.lastSentAt = Date.now();
                    sendSse(c.res, 'nav_patch', {
                        pages: hasChanges ? changedPages : undefined,
                        shared: sharedChanged ? shared : undefined,
                        ts: Date.now(),
                    });
                }
            }
        }
    } catch {
        // Silent during warm-up
    } finally {
        navBusy = false;
        const hasUnsentNavClient = getClientsByChannel('nav').some((c) => !c.sentInitial);
        if (navPendingRerun || hasUnsentNavClient) {
            navPendingRerun = false;
            setTimeout(() => {
                refreshNavRamAndPush({ scopes: ['all'], refreshUsers: true });
            }, 15);
        }
    }
}

let navDebounceTimer = null;
function scheduleNavPush(opts = {}, delayMs = 80) {
    if (getClientsByChannel('nav').length === 0) return;
    clearTimeout(navDebounceTimer);
    navDebounceTimer = setTimeout(() => {
        refreshNavRamAndPush(opts);
    }, delayMs);
}

// --- Background Push Loops (active only for subscribed channels) ---
setInterval(() => pushOtpsChannel(null, false), 2200);
setInterval(() => pushConsoleChannel(false), 3000);
setInterval(() => pushPrefixTrackerChannel(false), 3500);
setInterval(() => pushPrefixAnalyticsChannel(false), 4500);
setInterval(() => pushMonitoringChannel(false), 6000);
setInterval(() => refreshNavRamAndPush({ scopes: ['all'], refreshUsers: true }), 9000);

// Prune idle perUser RAM entries older than 20 minutes
setInterval(() => {
    const cutoff = Date.now() - 20 * 60 * 1000;
    for (const [k, v] of navRamStore.perUser.entries()) {
        if (!v?.ts || v.ts < cutoff) {
            navRamStore.perUser.delete(k);
        }
    }
}, 60000);

// Keepalive comment frame every 15s so Nginx / Cloudflare / Mobile NAT never drops SSE streams
setInterval(() => {
    for (const [id, c] of clients.entries()) {
        if (c.res.writableEnded || c.res.destroyed) {
            clients.delete(id);
            continue;
        }
        try {
            c.res.write(`:keepalive ${Date.now()}\n\n`);
        } catch {
            clients.delete(id);
        }
    }
}, 15000);

// --- HTTP & SSE Server ---
const VALID_CHANNELS = new Set([
    'nav',
    'monitoring',
    'otps',
    'prefix_tracker',
    'prefix_analytics',
    'console',
]);

function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Realtime-Signature, Cache-Control');
}

const server = http.createServer((req, res) => {
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    // Support both direct '/stream' and Nginx-forwarded '/v3rnet/realtime/stream'
    const cleanPath = parsedUrl.pathname.replace(/^\/v3rnet\/realtime/, '') || '/';

    // 1. Health Endpoint
    if (req.method === 'GET' && cleanPath === '/health') {
        const counts = {};
        for (const ch of VALID_CHANNELS) {
            counts[ch] = getClientsByChannel(ch).length;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
            JSON.stringify({
                ok: true,
                engine: 'v3rnet-realtime-node',
                uptime_sec: Math.floor(process.uptime()),
                worker_ready: worker.ready,
                connected_clients: clients.size,
                channels: counts,
            })
        );
        return;
    }

    // 2. Internal Instant Event Webhook from Laravel
    if (req.method === 'POST' && cleanPath === '/internal/notify') {
        const remoteAddr = req.socket.remoteAddress || '';
        const isLocal =
            remoteAddr === '127.0.0.1' ||
            remoteAddr === '::1' ||
            remoteAddr === '::ffff:127.0.0.1';

        let rawBody = '';
        req.on('data', (chunk) => {
            if (rawBody.length < 32768) rawBody += chunk.toString('utf8');
        });
        req.on('end', () => {
            const sig = String(req.headers['x-realtime-signature'] || '');
            if (!isLocal || !verifyInternalSignature(rawBody, sig)) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
                return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));

            try {
                const body = JSON.parse(rawBody);
                const topic = String(body?.topic || '');
                if (topic === 'monitoring') {
                    scheduleInstantMonitoringPush();
                    scheduleNavPush({ scopes: ['monitoring'], refreshUsers: false }, 220);
                } else if (topic === 'otps') {
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : null;
                    setTimeout(() => pushOtpsChannel(uid, true), 30);
                    scheduleNavPush({ scopes: ['base'], targetUid: uid, refreshUsers: true }, 90);
                } else if (topic === 'prefix_tracker') {
                    setTimeout(() => {
                        pushPrefixTrackerChannel(true);
                        pushPrefixAnalyticsChannel(true);
                    }, 30);
                    scheduleNavPush({ scopes: ['tracker'], refreshUsers: false }, 120);
                } else if (topic === 'nav_refresh') {
                    const scope = String(body?.payload?.scope || 'all');
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : null;
                    scheduleNavPush({ scopes: [scope], targetUid: uid, refreshUsers: true }, 45);
                }
            } catch {}
        });
        return;
    }

    // 2b. Direct Node RAM Page-Props Endpoint (Instant fallback before SSE bundle completes)
    if (req.method === 'GET' && cleanPath === '/nav-page') {
        const token = parsedUrl.searchParams.get('token') || '';
        const pageKey = (parsedUrl.searchParams.get('page') || '').trim();
        const user = verifyRealtimeToken(token);
        if (!user) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Unauthorized token' }));
            return;
        }
        const tz = (parsedUrl.searchParams.get('tz') || user.tz || 'Asia/Jakarta').trim();

        (async () => {
            try {
                const uKey = `${user.uid}|${tz}`;
                if (!navRamStore.console || !navRamStore.perUser.has(uKey)) {
                    await refreshNavRamAndPush({
                        scopes: ['all'],
                        refreshUsers: false,
                        forceTzs: [tz],
                        forceAdminUid: user.adm ? user.uid : 0,
                        forceIncludeAdmin: user.adm,
                        forceIncludeVvip: user.role === 'vvip',
                    });
                    if (!navRamStore.perUser.has(uKey)) {
                        const uRes = await worker.call('nav_user', {
                            users: [{ key: uKey, uid: user.uid, tz, adm: user.adm }],
                        });
                        if (uRes?.ok && uRes.data?.[uKey]) {
                            navRamStore.perUser.set(uKey, { ...uRes.data[uKey], ts: Date.now() });
                        }
                    }
                }
                const { pages, shared } = assembleUserNavSnapshot(user, tz);
                const hit = pageKey ? pages[pageKey] || null : null;
                res.writeHead(hit || !pageKey ? 200 : 404, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'no-store',
                });
                res.end(
                    JSON.stringify({
                        ok: Boolean(hit || !pageKey),
                        page: hit,
                        pages: !pageKey ? pages : undefined,
                        shared,
                        ts: Date.now(),
                    })
                );
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'Node nav error' }));
            }
        })();
        return;
    }

    // 3. SSE Real-Time Stream Endpoint
    if (req.method === 'GET' && cleanPath === '/stream') {
        const token = parsedUrl.searchParams.get('token') || '';
        const channel = parsedUrl.searchParams.get('channel') || '';

        if (!VALID_CHANNELS.has(channel)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid channel' }));
            return;
        }

        const user = verifyRealtimeToken(token);
        if (!user) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Unauthorized token' }));
            return;
        }

        // Enforce strict RBAC per channel
        if ((channel === 'monitoring' || channel === 'prefix_analytics') && !user.adm) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Admin role required' }));
            return;
        }
        if (channel === 'prefix_tracker' && !user.adm && user.role !== 'vvip') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'VVIP or Admin role required' }));
            return;
        }

        const params = {
            tz: (parsedUrl.searchParams.get('tz') || user.tz || 'Asia/Jakarta').trim(),
            date: (parsedUrl.searchParams.get('date') || '').trim(),
            days: Math.max(1, Math.min(30, Number(parsedUrl.searchParams.get('days') || '7') || 7)),
            service: (parsedUrl.searchParams.get('service') || 'ALL').trim().toUpperCase(),
            category: (parsedUrl.searchParams.get('category') || 'all').trim().toLowerCase(),
        };

        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, no-transform, must-revalidate',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        });

        if (req.socket) {
            req.socket.setNoDelay(true);
            req.socket.setKeepAlive(true);
        }

        const clientId = nextClientId++;
        const session = {
            id: clientId,
            user,
            channel,
            params,
            res,
            sentInitial: false,
            lastHash: '',
            lastSentAt: 0,
            connectedAt: Date.now(),
        };
        clients.set(clientId, session);

        // Immediate handshake frame
        sendSse(res, 'connected', {
            ok: true,
            channel,
            client_id: clientId,
            ts: Date.now(),
        });

        // Push initial live snapshot immediately on connect
        setTimeout(() => {
            if (!clients.has(clientId)) return;
            if (channel === 'nav') {
                // If RAM already has warm snapshot INCLUDING this user's isolated otps, push 0ms immediately!
                const uKey = `${user.uid}|${params.tz}`;
                const warm = assembleUserNavSnapshot(user, params.tz);
                if (navRamStore.perUser.has(uKey) && Object.keys(warm.pages).length >= 7) {
                    session.pageHashes = new Map();
                    for (const [pKey, pVal] of Object.entries(warm.pages)) {
                        session.pageHashes.set(pKey, sha1Json(pVal.props));
                    }
                    session.sharedHash = sha1Json(warm.shared);
                    session.sentInitial = true;
                    session.lastSentAt = Date.now();
                    sendSse(res, 'nav_bundle', { pages: warm.pages, shared: warm.shared, ts: Date.now() });
                }
                refreshNavRamAndPush({ scopes: ['all'], targetUid: user.uid, refreshUsers: true });
            } else if (channel === 'monitoring') pushMonitoringChannel(false);
            else if (channel === 'otps') pushOtpsChannel(user.uid, true);
            else if (channel === 'console') pushConsoleChannel(false);
            else if (channel === 'prefix_tracker') pushPrefixTrackerChannel(false);
            else if (channel === 'prefix_analytics') pushPrefixAnalyticsChannel(false);
        }, 15);

        const cleanup = () => {
            clients.delete(clientId);
        };
        req.on('close', cleanup);
        req.on('error', cleanup);
        return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
});

server.listen(PORT, HOST, () => {
    console.log(`[realtime.js] V3RNET Real-Time SSE Server listening on http://${HOST}:${PORT}`);
});

function gracefulExit() {
    console.log('[realtime.js] Shutting down gracefully...');
    for (const [, c] of clients) {
        try {
            c.res.end();
        } catch {}
    }
    clients.clear();
    worker.shutdown();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', gracefulExit);
process.on('SIGTERM', gracefulExit);
