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

            // Hash meaningful fields (exclude now_local clock so we push immediately on real changes, and every ~8s for clock)
            const coreHash = sha1Json({ s: snap.summary, u: snap.users, l: snap.logs?.[0]?.id });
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

// --- Background Push Loops (active only for subscribed channels) ---
setInterval(() => pushOtpsChannel(null, false), 2200);
setInterval(() => pushConsoleChannel(false), 3000);
setInterval(() => pushPrefixTrackerChannel(false), 3500);
setInterval(() => pushPrefixAnalyticsChannel(false), 4500);
setInterval(() => pushMonitoringChannel(false), 6000);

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
                } else if (topic === 'otps') {
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : null;
                    setTimeout(() => pushOtpsChannel(uid, true), 30);
                } else if (topic === 'prefix_tracker') {
                    setTimeout(() => {
                        pushPrefixTrackerChannel(true);
                        pushPrefixAnalyticsChannel(true);
                    }, 30);
                }
            } catch {}
        });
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
            if (channel === 'monitoring') pushMonitoringChannel(false);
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
