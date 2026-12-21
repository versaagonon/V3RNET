/**
 * V3RNET Multi-Threaded Archive Parser & Matcher Worker (node:worker_threads)
 * Tuned for multi-core servers (e.g. 8C/32GB): parses .txt archives and matches
 * 100,000+ rows against Prefix Tracker & Gacha ledgers completely off the main SSE thread.
 */
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzipAsync = promisify(zlib.gzip);

const MAP_3 = new Set([
    '211','212','213','216','218','220','221','222','223','224','225','226','227','228','229',
    '230','231','232','233','234','235','236','237','238','239','240','241','242','243','244',
    '245','246','248','249','250','251','252','253','254','255','256','257','258','260','261',
    '262','263','264','265','266','267','268','269','290','291','297','298','299',
    '350','351','352','353','354','355','356','357','358','359','370','371','372','373','374',
    '375','376','377','378','380','381','382','383','385','386','387','389',
    '420','421','423','500','501','502','503','504','505','506','507','508','509',
    '590','591','592','593','594','595','596','597','598','599',
    '670','672','673','674','675','676','677','678','679','680','681','682','683','685','686',
    '687','688','689','690','691','692','850','852','853','855','856','880','886',
    '960','961','962','963','964','965','966','967','968','970','971','972','973','974','975',
    '976','977','992','993','994','995','996','998',
]);

const MAP_2 = new Set([
    '20','27','30','31','32','33','34','36','39','40','41','43','44','45','46','47','48','49',
    '51','52','53','54','55','56','57','58','60','61','62','63','64','65','66','81','82','84',
    '86','90','91','92','93','94','95','98',
]);

function resolveCountryCodeFromDigits(digits) {
    if (!digits) return '0';
    if (digits.length >= 3) {
        const p3 = digits.slice(0, 3);
        if (MAP_3.has(p3)) return p3;
    }
    if (digits.length >= 2) {
        const p2 = digits.slice(0, 2);
        if (MAP_2.has(p2)) return p2;
    }
    const p1 = digits[0];
    if (p1 === '1' || p1 === '7') return p1;
    return digits.slice(0, Math.min(3, digits.length));
}

function extractDigitsFast(str) {
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        if (c >= 48 && c <= 57) out += str[i];
    }
    return out;
}

/**
 * Parses a single .txt archive file into compact tuples matching ExtractorController:
 * [0:uid, 1:phone, 2:phoneDigits, 3:cc, 4:uname, 5:lastSeen, 6:flags(bit0=prem,bit1=mutual), 7:name]
 */
async function parseSingleArchiveFile(fullPath) {
    const raw = await fs.readFile(fullPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    const tuples = [];
    let isFirst = true;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (isFirst && line.startsWith('No\t')) {
            isFirst = false;
            continue;
        }
        isFirst = false;

        const cols = line.split('\t');
        const uidRaw = (cols[1] || '-').trim();
        const uid = uidRaw ? uidRaw.replace(/\s+/g, '') : '-';

        const phone = (cols[2] || '-').trim() || '-';
        const phoneDigits = phone !== '-' ? extractDigitsFast(phone) : '';
        const cc = phoneDigits ? resolveCountryCodeFromDigits(phoneDigits) : '-';

        const unameRaw = (cols[3] || '-').trim();
        const uname =
            unameRaw && unameRaw !== '-'
                ? unameRaw.startsWith('@')
                    ? unameRaw
                    : '@' + unameRaw
                : '-';

        const lastSeen = (cols[4] || 'Long time ago').trim() || 'Long time ago';
        const isPrem = (cols[5] || 'NO').trim().toUpperCase() === 'YES';
        const isMutual = (cols[6] || 'NON-MUTUAL').trim().toUpperCase() === 'MUTUAL';
        const flags = (isPrem ? 1 : 0) | (isMutual ? 2 : 0);
        const name = (cols[7] || '-').trim() || '-';

        tuples.push([uid, phone, phoneDigits, cc, uname, lastSeen, flags, name]);
    }

    return tuples;
}

function matchPhoneToPrefixTracker(phoneDigits, trackerLookup) {
    if (!phoneDigits || !trackerLookup || !trackerLookup.map || trackerLookup.max_len < 3) {
        return null;
    }
    const map = trackerLookup.map;
    const startLen = Math.min(Number(trackerLookup.max_len) || 0, phoneDigits.length);
    const minLen = Math.max(3, Number(trackerLookup.min_len) || 3);

    let firstAny = null;
    for (let len = startLen; len >= minLen; len--) {
        const cand = phoneDigits.slice(0, len);
        const hit = map[cand];
        if (hit) {
            if (hit.has_telegram) return hit;
            if (firstAny === null) firstAny = hit;
        }
    }
    return firstAny;
}

/**
 * Assembles, deduplicates, and matches compact_v1 payload across 1 or 100s of files.
 */
async function assembleArchiveView({
    sourcesWithTuples,
    meta,
    isAllLatest,
    trackerLookup,
    gachaLookup,
    wantsGzip,
}) {
    const gMap = gachaLookup && typeof gachaLookup === 'object' ? gachaLookup : {};
    const sourcesDict = [];
    const rowsCompact = [];
    const matchedPrefixesAgg = [];
    const prefixIndexByDigits = new Map();
    const seenKeys = isAllLatest ? new Set() : null;

    let premiumCount = 0;
    let freshCount = 0;
    let gachaTriedCount = 0;
    let gachaSuccessCount = 0;
    let trackerTgMatchCount = 0;
    let trackerAnyMatchCount = 0;
    let totalRawRowsScanned = 0;

    for (let sIdx = 0; sIdx < sourcesWithTuples.length; sIdx++) {
        const srcEntry = sourcesWithTuples[sIdx];
        sourcesDict.push([srcEntry.filename, srcEntry.username, srcEntry.captured_at]);
        const tuples = srcEntry.tuples || [];
        totalRawRowsScanned += tuples.length;

        for (let idx = 0; idx < tuples.length; idx++) {
            const t = tuples[idx];
            const pd = t[2];
            const uid = t[0];

            if (seenKeys !== null) {
                const dedupKey = pd ? 'p:' + pd : uid !== '-' ? 'u:' + uid : `r:${sIdx}:${idx}`;
                if (seenKeys.has(dedupKey)) continue;
                seenKeys.add(dedupKey);
            }

            const flags = t[6];
            if ((flags & 1) !== 0) premiumCount++;

            let pIdx = -1;
            const tMatch = pd ? matchPhoneToPrefixTracker(pd, trackerLookup) : null;
            if (tMatch !== null) {
                trackerAnyMatchCount++;
                if (tMatch.has_telegram) trackerTgMatchCount++;
                const pKey = tMatch.digits;
                if (!prefixIndexByDigits.has(pKey)) {
                    pIdx = matchedPrefixesAgg.length;
                    prefixIndexByDigits.set(pKey, pIdx);
                    matchedPrefixesAgg.push({
                        idx: pIdx,
                        prefix: tMatch.prefix,
                        digits: tMatch.digits,
                        match_count: 0,
                        has_telegram: Boolean(tMatch.has_telegram),
                        is_live: Boolean(tMatch.is_live),
                        telegram_hits: Number(tMatch.telegram_hits || 0),
                        total_hits: Number(tMatch.total_hits || 0),
                        country: String(tMatch.country || 'Unknown'),
                        operator: String(tMatch.operator || '-'),
                        services: Array.isArray(tMatch.services) ? tMatch.services : [],
                    });
                } else {
                    pIdx = prefixIndexByDigits.get(pKey);
                }
                matchedPrefixesAgg[pIdx].match_count++;
            }

            const gCompact = pd && Object.prototype.hasOwnProperty.call(gMap, pd) ? gMap[pd] : 0;
            if (gCompact === 0) {
                freshCount++;
            } else {
                gachaTriedCount++;
                if (Array.isArray(gCompact) && gCompact[0] === 3) {
                    gachaSuccessCount++;
                }
            }

            const no = rowsCompact.length + 1;
            rowsCompact.push([
                no,
                uid,
                t[1], // phone
                t[4], // uname
                t[5], // lastSeen
                flags,
                t[3], // cc
                t[7], // name
                sIdx,
                pIdx,
                gCompact,
            ]);
        }
    }

    const finalMeta = {
        ...meta,
        row_count: rowsCompact.length,
        raw_rows_scanned: totalRawRowsScanned,
    };

    const sortedMatchedPrefixes = [...matchedPrefixesAgg].sort((a, b) => {
        if (a.has_telegram !== b.has_telegram) return (b.has_telegram ? 1 : 0) - (a.has_telegram ? 1 : 0);
        if (a.is_live !== b.is_live) return (b.is_live ? 1 : 0) - (a.is_live ? 1 : 0);
        if (a.match_count !== b.match_count) return b.match_count - a.match_count;
        return b.telegram_hits - a.telegram_hits;
    });

    const payloadObj = {
        ok: true,
        engine: 'realtime-worker-threads',
        format: 'compact_v1',
        meta: finalMeta,
        total: rowsCompact.length,
        raw_rows_scanned: totalRawRowsScanned,
        premium_count: premiumCount,
        regular_count: rowsCompact.length - premiumCount,
        fresh_count: freshCount,
        gacha_tried_count: gachaTriedCount,
        gacha_success_count: gachaSuccessCount,
        tracker_tg_match_count: trackerTgMatchCount,
        tracker_any_match_count: trackerAnyMatchCount,
        sources: sourcesDict,
        prefixes_by_idx: matchedPrefixesAgg,
        matched_prefixes: sortedMatchedPrefixes,
        rows_compact: rowsCompact,
    };

    const jsonString = JSON.stringify(payloadObj);
    if (wantsGzip && jsonString.length > 4096) {
        const gzBuf = await gzipAsync(Buffer.from(jsonString, 'utf8'), { level: zlib.constants.Z_BEST_SPEED });
        return { gzipped: true, buffer: gzBuf };
    }
    return { gzipped: false, jsonString };
}

parentPort?.on('message', async (msg) => {
    const { id, op, payload } = msg || {};
    try {
        if (op === 'parse_files') {
            const files = Array.isArray(payload?.files) ? payload.files : [];
            const parsed = [];
            for (const f of files) {
                const tuples = await parseSingleArchiveFile(f.fullPath);
                parsed.push({
                    filename: f.filename,
                    mtime: f.mtime,
                    size_bytes: f.size_bytes,
                    row_count: tuples.length,
                    tuples,
                });
            }
            parentPort?.postMessage({ id, ok: true, data: parsed });
        } else if (op === 'assemble_view') {
            const res = await assembleArchiveView(payload);
            parentPort?.postMessage({ id, ok: true, data: res });
        } else {
            parentPort?.postMessage({ id, ok: false, error: `Unknown thread op: ${op}` });
        }
    } catch (err) {
        parentPort?.postMessage({
            id,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
        });
    }
});
