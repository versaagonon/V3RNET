export interface ClientGachaProbeOverlay {
    status: 'pending' | 'invalid_stock';
    reason: 'out_of_stock' | 'invalid' | null;
    attempts: number;
    last_at: string;
    last_user: string | null;
    ts: number;
}

const clientProbesByDigits = new Map<string, ClientGachaProbeOverlay>();

function formatNowShort(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
        d.getHours()
    )}:${pad(d.getMinutes())}`;
}

export function classifyGachaErrorReason(message: string): 'out_of_stock' | 'invalid' {
    const m = (message || '').toLowerCase();
    if (
        m.includes('stock') ||
        m.includes('habis') ||
        m.includes('unavailable') ||
        m.includes('tidak tersedia') ||
        m.includes('empty') ||
        m.includes('no number')
    ) {
        return 'out_of_stock';
    }
    return 'invalid';
}

export function recordClientGachaProbe(
    rawInput: string,
    outcome: 'pending' | 'out_of_stock' | 'invalid',
    actorName?: string | null
): void {
    const trimmed = (rawInput || '').trim();
    if (!trimmed || /x/i.test(trimmed)) {
        return;
    }
    const digits = trimmed.replace(/\D+/g, '');
    if (digits.length < 8 || digits.length > 20) {
        return;
    }

    const prev = clientProbesByDigits.get(digits);
    const nextStatus: 'pending' | 'invalid_stock' =
        outcome === 'pending' || prev?.status === 'pending' ? 'pending' : 'invalid_stock';

    const overlay: ClientGachaProbeOverlay = {
        status: nextStatus,
        reason: nextStatus === 'invalid_stock' ? (outcome === 'pending' ? 'invalid' : outcome) : null,
        attempts: (prev?.attempts || 0) + 1,
        last_at: formatNowShort(),
        last_user: actorName || prev?.last_user || null,
        ts: Date.now(),
    };

    clientProbesByDigits.set(digits, overlay);

    if (typeof window !== 'undefined') {
        window.dispatchEvent(
            new CustomEvent('v3rnet:gacha-probe-recorded', {
                detail: { digits, overlay },
            })
        );
    }
}

export function getClientGachaProbe(digits: string): ClientGachaProbeOverlay | undefined {
    return digits ? clientProbesByDigits.get(digits) : undefined;
}

export function getAllClientGachaProbes(): Map<string, ClientGachaProbeOverlay> {
    return clientProbesByDigits;
}
