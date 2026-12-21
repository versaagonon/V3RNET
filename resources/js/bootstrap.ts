import axios from 'axios';
import { router } from '@inertiajs/react';

window.axios = axios;
window.axios.defaults.headers.common['X-Requested-With'] = 'XMLHttpRequest';

/**
 * Computes a compact, non-PII hardware & browser-integrity signature (`X-V3R-HW`)
 * to accurately distinguish:
 *  - 1 physical device rotating IPs (Dual-Stack IPv4/IPv6 or ISP CGNAT) vs
 *  - 2 distinct physical machines sharing 1 account,
 *  - Stealth WebDriver / Headless Chrome / SwiftShader bots, and
 *  - Reverse-proxy Web Clones / unauthorized iframe wrappers.
 */
function buildClientHardwareSignal(): string {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        return '';
    }
    try {
        const scr = window.screen
            ? `${window.screen.width}x${window.screen.height}@${Number((window.devicePixelRatio || 1).toFixed(2))}`
            : '0x0';
        const cores = Number((navigator as any).hardwareConcurrency || 0);
        const mem = Number((navigator as any).deviceMemory || 0);

        let gpuShort = '';
        try {
            const canvas = document.createElement('canvas');
            const gl =
                (canvas.getContext('webgl') as WebGLRenderingContext | null) ||
                (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
            if (gl) {
                const dbg = gl.getExtension('WEBGL_debug_renderer_info');
                const rawGpu = dbg
                    ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
                    : String(gl.getParameter(gl.RENDERER) || '');
                gpuShort = rawGpu
                    .replace(/ANGLE\s*\(/i, '')
                    .replace(/Direct3D.*$/i, '')
                    .replace(/[^a-zA-Z0-9 _/-]/g, '')
                    .trim()
                    .slice(0, 38);
            }
        } catch {}

        let tz = '';
        try {
            tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        } catch {}

        const winAny = window as any;
        const hasWebDriver =
            Boolean((navigator as any).webdriver) ||
            Boolean(winAny.__playwright) ||
            Boolean(winAny.__pw_manual) ||
            Boolean(winAny._phantom) ||
            Boolean(winAny.callPhantom) ||
            Boolean(winAny.__nightmare) ||
            Boolean(winAny.domAutomation) ||
            /SwiftShader|llvmpipe|Subzero/i.test(gpuShort);

        let isFramed = false;
        try {
            isFramed = window.self !== window.top;
        } catch {
            isFramed = true;
        }

        const host = (window.location?.host || '').slice(0, 80);

        // Deterministic short hash of physical machine traits (screen + cores + mem + gpu)
        const traitSeed = `${scr}|${cores}|${mem}|${gpuShort}`;
        let h = 2166136261;
        for (let i = 0; i < traitSeed.length; i++) {
            h ^= traitSeed.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        const hwId = (h >>> 0).toString(16).padStart(8, '0');

        return JSON.stringify({
            hw: hwId,
            sc: scr,
            c: cores,
            m: mem,
            g: gpuShort,
            tz: tz.slice(0, 40),
            wd: hasWebDriver ? 1 : 0,
            fr: isFramed ? 1 : 0,
            h: host,
        });
    } catch {
        return '';
    }
}

const cachedHwSignal = buildClientHardwareSignal();
if (cachedHwSignal) {
    window.axios.defaults.headers.common['X-V3R-HW'] = cachedHwSignal;
    try {
        router.on('before', (event: any) => {
            const visit = event?.detail?.visit;
            if (visit && visit.headers) {
                visit.headers['X-V3R-HW'] = cachedHwSignal;
            }
        });
    } catch {}
}
