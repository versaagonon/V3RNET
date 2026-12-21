#!/usr/bin/env node
/**
 * V3RNET Real-Time SSE Push & Multi-Threaded Archive Engine (realtime.js)
 * -----------------------------------------------------------------------
 * Pure Node.js 20+ zero-dependency real-time push & worker_threads server
 * tuned for multi-core servers (8C / 32GB RAM):
 *   1. Monitoring Akses (/monitoring)              [Admin Only - Instant Event + Live Radar]
 *   2. Ambil Nomor & Live OTP (/get-number)        [Per-User Isolated Fast-Lane Stream]
 *   3. Prefix Tracker (/prefix-tracker)            [Admin & VVIP]
 *   4. Pola Jam OTP / PROB (/prefix-analytics)     [Admin Only]
 *   5. List Success Prefix (/list-success-prefix)  [Admin Only - Live User OTP Stream]
 *   6. Konsol Live (/console)                      [All Authenticated Users]
 *   7. Multi-Threaded Archive Reader (/archive-view)[Admin Only - node:worker_threads Pool]
 *
 * Run with PM2:
 *   pm2 start /var/www/V3RNET/realtime.js --name v3rnet-realtime
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const BASE_DIR = path.dirname(__filename);
const ARCHIVE_DIR = path.join(BASE_DIR, 'storage', 'app', 'extractor_archives');
const ARCHIVE_WORKER_PATH = path.join(BASE_DIR, 'realtime_archive_worker.mjs');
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

const CPU_CORES = Math.max(2, os.cpus()?.length || 8);
const PHP_WORKERS_COUNT = Math.min(
    8,
    Math.max(2, Number(getConf('REALTIME_PHP_WORKERS', String(Math.min(4, Math.ceil(CPU_CORES / 2))))) || 4)
);
const ARCHIVE_THREADS_COUNT = Math.min(
    12,
    Math.max(2, Number(getConf('REALTIME_ARCHIVE_THREADS', String(Math.max(2, CPU_CORES - 2)))) || 6)
);

function resolveRawAppKey() {
    const raw = String(getConf('APP_KEY', '')).trim();
    if (raw.startsWith('base64:')) {
        const buf = Buffer.from(raw.slice(7), 'base64');
        if (buf.length >= 16) return buf;
    }
    const utf8Buf = Buffer.from(raw, 'utf8');
    if (utf8Buf.length >= 16) return utf8Buf;

    // Security hardening: NEVER fall back to a static predictable string!
    // Generate an ephemeral 32-byte CSPRNG secret so token forgery is impossible if APP_KEY is missing.
    console.error('[realtime.js][SECURITY] APP_KEY missing or <16 bytes! Using ephemeral random key.');
    return crypto.randomBytes(32);
}

const RAW_APP_KEY = resolveRawAppKey();
const APP_ENV = String(getConf('APP_ENV', 'production')).trim().toLowerCase();
const CONFIGURED_APP_ORIGIN = (() => {
    try {
        const u = new URL(String(getConf('APP_URL', '')).trim());
        return u.origin.toLowerCase();
    } catch {
        return '';
    }
})();

// Live Revocation Ledger: immediately blocks banned/deleted/expired users before their 2h token expires
const revokedUsersUntil = new Map(); // uid -> unixSec

function revokeUserImmediately(uid, ttlSec = 7500) {
    if (!uid || typeof uid !== 'number') return;
    revokedUsersUntil.set(uid, Math.floor(Date.now() / 1000) + ttlSec);
    for (const [cid, c] of clients.entries()) {
        if (c.user?.uid === uid) {
            sendSse(c.res, 'revoked', { ok: false, banned: true, ts: Date.now() });
            try {
                c.res.end();
            } catch {}
            clients.delete(cid);
        }
    }
    for (const k of navRamStore.perUser.keys()) {
        if (k.startsWith(`${uid}|`)) {
            navRamStore.perUser.delete(k);
        }
    }
}

function unrevokeUser(uid) {
    if (!uid || typeof uid !== 'number') return;
    revokedUsersUntil.delete(uid);
}

function isUidRevoked(uid) {
    const exp = revokedUsersUntil.get(uid);
    if (!exp) return false;
    if (exp < Math.floor(Date.now() / 1000)) {
        revokedUsersUntil.delete(uid);
        return false;
    }
    return true;
}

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
        if (isUidRevoked(payload.uid)) {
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
    constructor(slotIndex = 0) {
        this.slotIndex = slotIndex;
        this.proc = null;
        this.ready = false;
        this.shuttingDown = false;
        this.seq = 0;
        this.inFlight = 0;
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

        // Absorb EPIPE errors when the worker exits while a write is in flight
        child.stdin.on('error', (err) => {
            if (err && err.code === 'EPIPE') return;
            console.error(`[realtime.js][worker-${this.slotIndex}-stdin]`, err?.message || err);
        });

        // Strict LF (\n) frame buffering (avoids readline splitting on Unicode \u2028/\u2029 or huge JSON chunks)
        let stdoutBuf = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            stdoutBuf += chunk;
            let nlIdx;
            while ((nlIdx = stdoutBuf.indexOf('\n')) !== -1) {
                const rawLine = stdoutBuf.slice(0, nlIdx);
                stdoutBuf = stdoutBuf.slice(nlIdx + 1);
                const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
                const idx = line.indexOf(FRAME_PREFIX);
                if (idx === -1) continue;
                const jsonPart = line.slice(idx + FRAME_PREFIX.length);
                try {
                    const msg = JSON.parse(jsonPart);
                    if (msg && msg.ready) {
                        this.ready = true;
                        console.log(
                            `[realtime.js] Warm Laravel worker #${this.slotIndex} ready (PID ${msg.pid})`
                        );
                        continue;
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
                    console.error(
                        `[realtime.js][worker-${this.slotIndex}] JSON parse error:`,
                        err.message,
                        `(len=${jsonPart.length})`
                    );
                }
            }
            // Safety cap if runaway non-framed output grows beyond 32 MB
            if (stdoutBuf.length > 32 * 1024 * 1024) {
                stdoutBuf = '';
            }
        });

        child.stderr.on('data', (chunk) => {
            const txt = chunk.toString('utf8').trim();
            if (txt) {
                console.error(`[realtime.js][worker-${this.slotIndex}-stderr]`, txt.slice(0, 400));
            }
        });

        child.on('exit', (code, signal) => {
            stdoutBuf = '';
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
        this.inFlight++;
        this.queue = this.queue
            .catch(() => {})
            .then(() => this._sendRaw(op, payload, timeoutMs))
            .finally(() => {
                this.inFlight = Math.max(0, this.inFlight - 1);
            });
        return this.queue;
    }

    _sendRaw(op, payload, timeoutMs) {
        return new Promise((resolve, reject) => {
            if (this.shuttingDown) {
                return reject(new Error('Shutting down'));
            }
            if (!this.proc || !this.proc.stdin || !this.proc.stdin.writable || this.proc.stdin.destroyed) {
                this.start();
                return reject(new Error('Worker starting'));
            }

            const id = ++this.seq;
            const timer = setTimeout(() => {
                if (this.pending.has(id)) {
                    this.pending.delete(id);
                    reject(new Error(`Worker op '${op}' timed out after ${timeoutMs}ms`));
                    try {
                        this.proc?.kill('SIGKILL');
                    } catch {}
                }
            }, timeoutMs);

            this.pending.set(id, { resolve, reject, timer });
            const line = JSON.stringify({ id, op, ...payload }) + '\n';
            try {
                this.proc.stdin.write(line, 'utf8', (err) => {
                    if (err) {
                        clearTimeout(timer);
                        this.pending.delete(id);
                        reject(err);
                    }
                });
            } catch (err) {
                clearTimeout(timer);
                this.pending.delete(id);
                reject(err);
            }
        }).finally(() => {
            if (
                this.needsRecycle &&
                this.pending.size === 0 &&
                this.proc &&
                this.proc.stdin &&
                this.proc.stdin.writable &&
                !this.proc.stdin.destroyed &&
                !this.shuttingDown
            ) {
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

/**
 * Multi-Process Warm Laravel Worker Pool with Dedicated Fast-Lane Routing!
 * Worker #0 prioritizes fast user-facing ops (`otps`, `prefix_success`, `archive_lookups`, `nav_user`)
 * so `/get-number` live OTPs NEVER wait behind upstream `prefix_tracker` or `nav_global` sweeps.
 */
const FAST_LANE_OPS = new Set(['otps', 'prefix_success', 'archive_lookups', 'nav_user', 'ping']);

class WarmArtisanWorkerPool {
    constructor(size) {
        this.workers = Array.from({ length: size }, (_, idx) => new WarmArtisanWorker(idx));
        this.rr = 1;
    }

    start() {
        for (const w of this.workers) {
            w.start();
        }
    }

    get ready() {
        return this.workers.some((w) => w.ready);
    }

    get readyCount() {
        return this.workers.filter((w) => w.ready).length;
    }

    pickWorker(op) {
        if (this.workers.length === 1) return this.workers[0];

        if (FAST_LANE_OPS.has(op)) {
            const fastLane = this.workers[0];
            if (fastLane.ready && fastLane.inFlight === 0) {
                return fastLane;
            }
            // Pick any idle ready worker first, else least inFlight across all workers
            let best = fastLane;
            for (const w of this.workers) {
                if (w.ready && (!best.ready || w.inFlight < best.inFlight)) {
                    best = w;
                }
            }
            return best;
        }

        // Background / heavy ops use workers #1..#N-1 so Worker #0 stays free for instant OTPs!
        let best = null;
        for (let i = 1; i < this.workers.length; i++) {
            const offset = ((this.rr + i - 1) % (this.workers.length - 1)) + 1;
            const cand = this.workers[offset];
            if (!cand.ready) continue;
            if (!best || cand.inFlight < best.inFlight) {
                best = cand;
                if (cand.inFlight === 0) break;
            }
        }
        this.rr = (this.rr + 1) % Math.max(1, this.workers.length - 1);
        return best || this.workers[0];
    }

    call(op, payload = {}, timeoutMs = 14000) {
        return this.pickWorker(op).call(op, payload, timeoutMs);
    }

    shutdown() {
        for (const w of this.workers) {
            w.shutdown();
        }
    }
}

const worker = new WarmArtisanWorkerPool(PHP_WORKERS_COUNT);
worker.start();

/**
 * Multi-Threaded Archive Engine (`node:worker_threads`) tuned for 8C/32GB servers.
 * Fans out .txt parsing and 100k+ row matching across OS threads while keeping parsed tuples warm in 32GB RAM.
 */
class ArchiveWorkerThreadPool {
    constructor(threadCount) {
        this.size = threadCount;
        this.threads = [];
        this.seq = 0;
        this.rr = 0;
        this.shuttingDown = false;
    }

    start() {
        if (!fs.existsSync(ARCHIVE_WORKER_PATH)) return;
        for (let i = 0; i < this.size; i++) {
            this._spawnSlot(i);
        }
    }

    _spawnSlot(slotIdx) {
        if (this.shuttingDown) return;
        const w = new Worker(ARCHIVE_WORKER_PATH);
        const slot = {
            slotIdx,
            worker: w,
            inFlight: 0,
            pending: new Map(),
        };

        w.on('message', (msg) => {
            if (!msg || msg.id === undefined) return;
            const entry = slot.pending.get(msg.id);
            if (!entry) return;
            slot.pending.delete(msg.id);
            slot.inFlight = Math.max(0, slot.inFlight - 1);
            clearTimeout(entry.timer);
            if (msg.ok) {
                entry.resolve(msg.data);
            } else {
                entry.reject(new Error(msg.error || 'Archive worker thread error'));
            }
        });

        w.on('error', (err) => {
            console.error(`[realtime.js][archive-thread-${slotIdx}]`, err.message);
        });

        w.on('exit', (code) => {
            for (const [, entry] of slot.pending) {
                clearTimeout(entry.timer);
                entry.reject(new Error(`Archive thread #${slotIdx} exited (${code})`));
            }
            slot.pending.clear();
            slot.inFlight = 0;
            if (!this.shuttingDown) {
                setTimeout(() => this._spawnSlot(slotIdx), 400);
            }
        });

        this.threads[slotIdx] = slot;
    }

    run(op, payload, timeoutMs = 25000) {
        if (this.threads.length === 0) {
            return Promise.reject(new Error('Archive worker threads unavailable'));
        }

        let best = this.threads[this.rr % this.threads.length];
        this.rr = (this.rr + 1) % this.threads.length;
        for (const slot of this.threads) {
            if (slot && slot.inFlight < best.inFlight) {
                best = slot;
                if (slot.inFlight === 0) break;
            }
        }

        return new Promise((resolve, reject) => {
            const id = ++this.seq;
            best.inFlight++;
            const timer = setTimeout(() => {
                if (best.pending.has(id)) {
                    best.pending.delete(id);
                    best.inFlight = Math.max(0, best.inFlight - 1);
                    reject(new Error(`Archive thread op '${op}' timed out`));
                }
            }, timeoutMs);

            best.pending.set(id, { resolve, reject, timer });
            best.worker.postMessage({ id, op, payload });
        });
    }

    async shutdown() {
        this.shuttingDown = true;
        await Promise.allSettled(this.threads.map((s) => s?.worker?.terminate()));
    }
}

const archiveThreads = new ArchiveWorkerThreadPool(ARCHIVE_THREADS_COUNT);
archiveThreads.start();

/**
 * 32GB RAM Hot Archive Store:
 *   archiveTupleRamCache: Map<filename, { mtime, size_bytes, row_count, username, country_code, captured_ts, tuples }>
 *   archiveLookupCache:   { ts, tracker, gacha }
 */
const archiveTupleRamCache = new Map();
let archiveLookupCache = { ts: 0, tracker: null, gacha: null };
let archiveLookupPromise = null;

function invalidateArchiveLookups() {
    archiveLookupCache.ts = 0;
}

async function getFreshArchiveLookups() {
    if (archiveLookupCache.tracker && Date.now() - archiveLookupCache.ts < 4000) {
        return archiveLookupCache;
    }
    if (archiveLookupPromise) {
        return archiveLookupPromise;
    }
    archiveLookupPromise = (async () => {
        try {
            const res = await worker.call('archive_lookups', {}, 10000);
            if (res?.ok && res.data) {
                archiveLookupCache = {
                    ts: Date.now(),
                    tracker: res.data.tracker || { map: {}, min_len: 3, max_len: 0 },
                    gacha: res.data.gacha || {},
                };
            }
        } catch {
            // Retain last warm lookup if worker is recycling
        } finally {
            archiveLookupPromise = null;
        }
        return archiveLookupCache;
    })();
    return archiveLookupPromise;
}

function formatEpochInTz(epochSec, tz) {
    const safeMs = Math.max(0, Number(epochSec) || Math.floor(Date.now() / 1000)) * 1000;
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz || 'Asia/Jakarta',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
        }).formatToParts(new Date(safeMs));
        const m = {};
        for (const p of parts) m[p.type] = p.value;
        const hr = m.hour === '24' ? '00' : m.hour;
        const dateStr = `${m.year}-${m.month}-${m.day}`;
        return {
            captured_date: dateStr,
            captured_at: `${dateStr} ${hr}:${m.minute}:${m.second}`,
        };
    } catch {
        const iso = new Date(safeMs).toISOString();
        return {
            captured_date: iso.slice(0, 10),
            captured_at: iso.slice(0, 19).replace('T', ' '),
        };
    }
}

function parseFilenameArchiveMeta(filename, mtimeSec, sizeBytes) {
    let username = '-';
    let country_code = '-';
    let captured_ts = mtimeSec;

    const m = /^v3rnet_extract_(.+)_(\d{8})_(\d{6})_(\d+)\.txt$/.exec(filename);
    if (m) {
        username = m[1];
        country_code = m[4];
        const y = Number(m[2].slice(0, 4));
        const mo = Number(m[2].slice(4, 6)) - 1;
        const d = Number(m[2].slice(6, 8));
        const h = Number(m[3].slice(0, 2));
        const mi = Number(m[3].slice(2, 4));
        const s = Number(m[3].slice(4, 6));
        const parsedMs = Date.UTC(y, mo, d, h, mi, s);
        if (!Number.isNaN(parsedMs)) {
            captured_ts = Math.floor(parsedMs / 1000);
        }
    } else {
        const m2 = /^v3rnet_extract_([^_]+)_/.exec(filename);
        if (m2) username = m2[1];
    }

    return {
        filename,
        username,
        country_code,
        captured_ts,
        mtime: mtimeSec,
        size_bytes: sizeBytes,
    };
}

/**
 * Scans storage/app/extractor_archives/*.txt asynchronously and parses any uncached/modified files
 * in parallel across all worker threads (`ARCHIVE_THREADS_COUNT`).
 */
async function syncArchiveFilesIntoRam(displayTz) {
    if (!fs.existsSync(ARCHIVE_DIR)) {
        return [];
    }

    let phpMetaIndex = {};
    const indexPath = path.join(ARCHIVE_DIR, '.meta_index_v2.json');
    if (fs.existsSync(indexPath)) {
        try {
            const rawIdx = await fsp.readFile(indexPath, 'utf8');
            const parsed = JSON.parse(rawIdx);
            if (parsed && typeof parsed === 'object') {
                phpMetaIndex = parsed;
            }
        } catch {}
    }

    const entries = await fsp.readdir(ARCHIVE_DIR, { withFileTypes: true });
    const txtNames = entries
        .filter((e) => e.isFile() && /^[a-zA-Z0-9._-]+\.txt$/.test(e.name))
        .map((e) => e.name);

    const seenSet = new Set(txtNames);
    for (const cachedKey of archiveTupleRamCache.keys()) {
        if (!seenSet.has(cachedKey)) {
            archiveTupleRamCache.delete(cachedKey);
        }
    }

    const statsList = await Promise.all(
        txtNames.map(async (filename) => {
            const fullPath = path.join(ARCHIVE_DIR, filename);
            try {
                const st = await fsp.stat(fullPath);
                return {
                    filename,
                    fullPath,
                    mtime: Math.floor(st.mtimeMs / 1000),
                    size_bytes: st.size,
                };
            } catch {
                return null;
            }
        })
    );

    const validStats = statsList.filter(Boolean);
    const toParse = [];

    for (const st of validStats) {
        const cached = archiveTupleRamCache.get(st.filename);
        if (!cached || cached.mtime !== st.mtime || cached.size_bytes !== st.size_bytes) {
            toParse.push(st);
        }
    }

    if (toParse.length > 0) {
        // Fan out uncached files across all worker_threads concurrently!
        const chunkCount = Math.min(ARCHIVE_THREADS_COUNT, toParse.length);
        const buckets = Array.from({ length: chunkCount }, () => []);
        toParse.forEach((item, idx) => {
            buckets[idx % chunkCount].push(item);
        });

        const threadResults = await Promise.all(
            buckets.map((filesBatch) => archiveThreads.run('parse_files', { files: filesBatch }))
        );

        for (const batchOut of threadResults) {
            if (!Array.isArray(batchOut)) continue;
            for (const parsedFile of batchOut) {
                const phpMeta = phpMetaIndex[parsedFile.filename];
                const baseMeta = parseFilenameArchiveMeta(
                    parsedFile.filename,
                    parsedFile.mtime,
                    parsedFile.size_bytes
                );
                archiveTupleRamCache.set(parsedFile.filename, {
                    ...baseMeta,
                    captured_ts: Number(phpMeta?.captured_ts ?? baseMeta.captured_ts),
                    row_count: parsedFile.row_count,
                    tuples: parsedFile.tuples,
                });
            }
        }
    }

    const filesMeta = [];
    for (const st of validStats) {
        const entry = archiveTupleRamCache.get(st.filename);
        if (!entry) continue;
        const dt = formatEpochInTz(entry.captured_ts || entry.mtime, displayTz);
        filesMeta.push({
            filename: entry.filename,
            username: entry.username,
            country_code: entry.country_code,
            captured_at: dt.captured_at,
            captured_date: dt.captured_date,
            captured_ts: entry.captured_ts,
            mtime: entry.mtime,
            size_bytes: entry.size_bytes,
            row_count: entry.row_count,
            tuples: entry.tuples,
        });
    }

    filesMeta.sort((a, b) => (b.captured_ts || b.mtime) - (a.captured_ts || a.mtime));
    return filesMeta;
}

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
    successByTz: new Map(),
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
        const succ = navRamStore.successByTz.get(tz);
        if (succ) {
            pages['prefix-success'] = {
                component: 'PrefixTracker/SuccessList',
                props: { initialSuccess: succ },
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
    } catch {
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

let successPrefixBusy = false;
async function pushPrefixSuccessChannel(forceAll = false) {
    const subs = getClientsByChannel('prefix_success');
    if (subs.length === 0 || successPrefixBusy) return;
    successPrefixBusy = true;

    try {
        const specsMap = new Map();
        for (const c of subs) {
            const rawDate = String(c.params.date || 'ALL').trim();
            const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : 'ALL';
            const key = `${c.params.tz}|${date}`;
            if (!specsMap.has(key)) {
                specsMap.set(key, { key, tz: c.params.tz, date });
            }
        }

        const res = await worker.call('prefix_success', {
            sync: getClientsByChannel('otps').length === 0,
            specs: Array.from(specsMap.values()),
        });
        if (!res?.ok || !res.data) return;

        for (const c of subs) {
            const rawDate = String(c.params.date || 'ALL').trim();
            const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : 'ALL';
            const key = `${c.params.tz}|${date}`;
            const snap = res.data[key];
            if (!snap) continue;
            if (date === 'ALL') {
                navRamStore.successByTz.set(c.params.tz, snap);
            }

            const coreHash = sha1Json({
                d: snap.selected_date || date,
                tot: snap.total_count,
                firstId: snap.items?.[0]?.id,
                cnt: snap.items?.length,
                pCnt: snap.platforms?.length,
            });

            if (forceAll || !c.sentInitial || c.lastHash !== coreHash || Date.now() - c.lastSentAt >= 6000) {
                c.lastHash = coreHash;
                c.lastSentAt = Date.now();
                c.sentInitial = true;
                sendSse(c.res, 'prefix_success', snap);
            }
        }
    } catch {
    } finally {
        successPrefixBusy = false;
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
                if (d.success_by_tz) {
                    for (const [z, v] of Object.entries(d.success_by_tz)) {
                        navRamStore.successByTz.set(z, v);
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
                        if (val?.account?.is_banned) {
                            const bannedUid = Number(uKey.split('|')[0]);
                            if (bannedUid > 0) {
                                revokeUserImmediately(bannedUid);
                                continue;
                            }
                        }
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
setInterval(() => pushOtpsChannel(null, false), 1500);
setInterval(() => pushConsoleChannel(false), 3000);
setInterval(() => pushPrefixTrackerChannel(false), 3500);
setInterval(() => pushPrefixAnalyticsChannel(false), 4500);
setInterval(() => pushPrefixSuccessChannel(false), 3800);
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
    'prefix_success',
    'console',
]);

function isAllowedCorsOrigin(originHeader, req) {
    if (!originHeader) return false;
    try {
        const parsed = new URL(originHeader);
        const normOrigin = parsed.origin.toLowerCase();
        if (CONFIGURED_APP_ORIGIN && normOrigin === CONFIGURED_APP_ORIGIN) {
            return true;
        }
        const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
            .split(',')[0]
            .trim()
            .toLowerCase()
            .replace(/:\d+$/, '');
        if (reqHost && parsed.hostname.toLowerCase() === reqHost) {
            return true;
        }
        if (
            APP_ENV === 'local' &&
            (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
        ) {
            return true;
        }
    } catch {}
    return false;
}

function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    if (origin && isAllowedCorsOrigin(origin, req)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Realtime-Signature, Cache-Control');
    }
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
                engine: 'v3rnet-realtime-node-multithread',
                uptime_sec: Math.floor(process.uptime()),
                worker_ready: worker.ready,
                php_workers: PHP_WORKERS_COUNT,
                php_workers_ready: worker.readyCount,
                archive_threads: ARCHIVE_THREADS_COUNT,
                archive_cached_files: archiveTupleRamCache.size,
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
                if (topic === 'user_revoked') {
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : 0;
                    if (uid > 0) revokeUserImmediately(uid);
                } else if (topic === 'user_unrevoked') {
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : 0;
                    if (uid > 0) unrevokeUser(uid);
                } else if (topic === 'monitoring') {
                    scheduleInstantMonitoringPush();
                    scheduleNavPush({ scopes: ['monitoring'], refreshUsers: false }, 220);
                } else if (topic === 'otps') {
                    invalidateArchiveLookups();
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : null;
                    setTimeout(() => {
                        pushOtpsChannel(uid, true);
                        pushPrefixSuccessChannel(true);
                    }, 10);
                    scheduleNavPush({ scopes: ['base', 'tracker'], targetUid: uid, refreshUsers: true }, 75);
                } else if (topic === 'prefix_success') {
                    invalidateArchiveLookups();
                    setTimeout(() => pushPrefixSuccessChannel(true), 15);
                    scheduleNavPush({ scopes: ['tracker'], refreshUsers: false }, 100);
                } else if (topic === 'prefix_tracker') {
                    invalidateArchiveLookups();
                    setTimeout(() => {
                        pushPrefixTrackerChannel(true);
                        pushPrefixAnalyticsChannel(true);
                    }, 20);
                    scheduleNavPush({ scopes: ['tracker'], refreshUsers: false }, 120);
                } else if (topic === 'nav_refresh') {
                    invalidateArchiveLookups();
                    const scope = String(body?.payload?.scope || 'all');
                    const uid = typeof body?.payload?.uid === 'number' ? body.payload.uid : null;
                    scheduleNavPush({ scopes: [scope], targetUid: uid, refreshUsers: true }, 45);
                }
            } catch {}
        });
        return;
    }

    // 2a. Multi-Threaded Admin Archive View Endpoint (/archive-view or /v3rnet/realtime/archive-view)
    if (req.method === 'GET' && cleanPath === '/archive-view') {
        const token = parsedUrl.searchParams.get('token') || '';
        const user = verifyRealtimeToken(token);
        if (!user) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Unauthorized token' }));
            return;
        }
        if (!user.adm) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Admin role required' }));
            return;
        }

        const displayTz = (parsedUrl.searchParams.get('tz') || user.tz || 'Asia/Jakarta').trim();
        const fileQuery = (parsedUrl.searchParams.get('file') || '').trim();
        const isAllLatest = fileQuery === '__ALL_LATEST__';
        let dateFrom = (parsedUrl.searchParams.get('date_from') || '').trim();
        let dateTo = (parsedUrl.searchParams.get('date_to') || '').trim();
        const folderUser = (parsedUrl.searchParams.get('folder_user') || '').trim();

        if (dateFrom && !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) dateFrom = '';
        if (dateTo && !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) dateTo = '';

        const acceptEncoding = String(req.headers['accept-encoding'] || '');
        const wantsGzip = /\bgzip\b/i.test(acceptEncoding);

        (async () => {
            try {
                const [allFiles, lookups] = await Promise.all([
                    syncArchiveFilesIntoRam(displayTz),
                    getFreshArchiveLookups(),
                ]);

                let sourcesWithTuples = [];
                let meta = null;

                if (isAllLatest) {
                    const matchingFiles = allFiles.filter((f) => {
                        const fDate = f.captured_date || f.captured_at.slice(0, 10);
                        if (dateFrom && fDate < dateFrom) return false;
                        if (dateTo && fDate > dateTo) return false;
                        if (folderUser && folderUser !== 'ALL' && f.username !== folderUser) return false;
                        return true;
                    });

                    let totalSize = 0;
                    for (const f of matchingFiles) {
                        totalSize += Number(f.size_bytes || 0);
                        sourcesWithTuples.push({
                            filename: f.filename,
                            username: f.username,
                            captured_at: f.captured_at,
                            tuples: f.tuples,
                        });
                    }

                    let dateRangeLabel = '';
                    if (dateFrom && dateTo) {
                        dateRangeLabel = dateFrom === dateTo ? ` • ${dateFrom}` : ` • ${dateFrom} s/d ${dateTo}`;
                    } else if (dateFrom) {
                        dateRangeLabel = ` • >= ${dateFrom}`;
                    } else if (dateTo) {
                        dateRangeLabel = ` • <= ${dateTo}`;
                    }

                    const userScope = folderUser && folderUser !== 'ALL' ? folderUser : 'SEMUA USER';
                    const nowFmt = formatEpochInTz(Math.floor(Date.now() / 1000), displayTz);
                    meta = {
                        filename: '__ALL_LATEST__',
                        username: `${userScope} (${matchingFiles.length} file${dateRangeLabel})`,
                        country_code: 'ALL',
                        captured_at: matchingFiles[0]?.captured_at || nowFmt.captured_at,
                        captured_date: matchingFiles[0]?.captured_date || nowFmt.captured_date,
                        mtime: matchingFiles[0]?.mtime || Math.floor(Date.now() / 1000),
                        size_bytes: totalSize,
                        row_count: 0,
                        merged_files_count: matchingFiles.length,
                        raw_rows_scanned: 0,
                    };
                } else {
                    const cleanName = path.basename(fileQuery);
                    if (!cleanName || !/^[a-zA-Z0-9._-]+\.txt$/.test(cleanName)) {
                        res.writeHead(404, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ ok: false, message: 'File arsip tidak ditemukan.' }));
                        return;
                    }
                    const found = allFiles.find((f) => f.filename === cleanName);
                    if (!found) {
                        res.writeHead(404, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ ok: false, message: 'File arsip tidak ditemukan.' }));
                        return;
                    }
                    meta = {
                        filename: found.filename,
                        username: found.username,
                        country_code: found.country_code,
                        captured_at: found.captured_at,
                        captured_date: found.captured_date,
                        captured_ts: found.captured_ts,
                        mtime: found.mtime,
                        size_bytes: found.size_bytes,
                        row_count: found.row_count,
                    };
                    sourcesWithTuples = [
                        {
                            filename: found.filename,
                            username: found.username,
                            captured_at: found.captured_at,
                            tuples: found.tuples,
                        },
                    ];
                }

                const assembled = await archiveThreads.run('assemble_view', {
                    sourcesWithTuples,
                    meta,
                    isAllLatest,
                    trackerLookup: lookups?.tracker || { map: {}, min_len: 3, max_len: 0 },
                    gachaLookup: lookups?.gacha || {},
                    wantsGzip,
                });

                if (assembled.gzipped && assembled.buffer) {
                    res.writeHead(200, {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Content-Encoding': 'gzip',
                        'Cache-Control': 'no-store',
                    });
                    res.end(Buffer.from(assembled.buffer));
                } else {
                    res.writeHead(200, {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Cache-Control': 'no-store',
                    });
                    res.end(assembled.jsonString);
                }
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(
                    JSON.stringify({
                        ok: false,
                        error: err instanceof Error ? err.message : 'Archive thread engine error',
                    })
                );
            }
        })();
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
            } catch {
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
        if (
            (channel === 'monitoring' ||
                channel === 'prefix_analytics' ||
                channel === 'prefix_success') &&
            !user.adm
        ) {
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
            else if (channel === 'prefix_success') pushPrefixSuccessChannel(false);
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
    console.log(
        `[realtime.js] V3RNET Real-Time SSE & Multi-Thread Engine listening on http://${HOST}:${PORT} (${PHP_WORKERS_COUNT} PHP workers, ${ARCHIVE_THREADS_COUNT} archive threads)`
    );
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
    archiveThreads.shutdown().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', gracefulExit);
process.on('SIGTERM', gracefulExit);
