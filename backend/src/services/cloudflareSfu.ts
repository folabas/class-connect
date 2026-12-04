/**
 * Cloudflare Realtime SFU, called from the server only.
 *
 * The app token is a long-lived secret: a browser holding it could publish
 * anything into any session. Every call goes through our backend, which checks
 * permissions first (ADR-002). Endpoint shapes follow Cloudflare's Realtime
 * API ("sessions/new", "tracks/new", "renegotiate", "tracks/close"), as in
 * Cloudflare's own echo demo.
 *
 * Cloudflare has no rooms or users, only sessions (one per RTCPeerConnection)
 * and named tracks. Rooms, roles and permissions are ours (docs/02 section 2.3).
 */

import { env } from '../config/env';
import { AppError } from '../utils/errors';

const BASE = 'https://rtc.live.cloudflare.com/v1';
const TIMEOUT_MS = 10_000;

export interface SessionDescription {
    type: 'offer' | 'answer';
    sdp: string;
}

export interface CfTrackRequest {
    location: 'local' | 'remote';
    trackName: string;
    /** local: the transceiver mid carrying the track. */
    mid?: string;
    /** remote: the publisher's Cloudflare session id. */
    sessionId?: string;
}

export interface CfTrackResult {
    mid?: string;
    trackName?: string;
    sessionId?: string;
    errorCode?: string;
    errorDescription?: string;
}

export interface CfResponse {
    sessionId?: string;
    sessionDescription?: SessionDescription;
    requiresImmediateRenegotiation?: boolean;
    tracks?: CfTrackResult[];
    errorCode?: string;
    errorDescription?: string;
}

export function isSfuConfigured(): boolean {
    return env.sfuEnabled;
}

async function call(path: string, method: 'POST' | 'PUT', body?: unknown): Promise<CfResponse> {
    if (!isSfuConfigured()) {
        throw new AppError(503, 'SFU_UNAVAILABLE', 'Audio and video are not set up on this server yet.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    try {
        response = await fetch(`${BASE}/apps/${env.CLOUDFLARE_SFU_APP_ID}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${env.CLOUDFLARE_SFU_APP_TOKEN}`,
                'Content-Type': 'application/json',
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: controller.signal,
        });
    } catch (error) {
        console.error('Cloudflare SFU request failed:', (error as Error).message);
        throw new AppError(502, 'SFU_ERROR', 'Could not reach the media server. Please try again.');
    } finally {
        clearTimeout(timer);
    }

    const payload = (await response.json().catch(() => ({}))) as CfResponse;
    if (!response.ok || payload.errorCode) {
        console.error(`Cloudflare SFU ${method} ${path} -> ${response.status} ${payload.errorCode ?? ''} ${payload.errorDescription ?? ''}`);
        if (response.status === 401 || response.status === 403) {
            throw new AppError(503, 'SFU_UNAVAILABLE', 'The media server rejected our credentials. Check CLOUDFLARE_SFU_APP_ID / TOKEN.');
        }
        throw new AppError(502, 'SFU_ERROR', payload.errorDescription ?? 'The media server returned an error.');
    }
    return payload;
}

/** Throws if any individual track in a response failed. */
export function assertTracksOk(result: CfResponse): void {
    const failed = result.tracks?.find((t) => t.errorCode);
    if (failed) {
        throw new AppError(502, 'SFU_ERROR', `Track ${failed.trackName ?? failed.mid ?? ''} failed: ${failed.errorDescription ?? failed.errorCode}`);
    }
}

export const sfu = {
    /**
     * One per RTCPeerConnection. We always send the browser's initial offer:
     * Cloudflare refuses tracks on a session whose PeerConnection is not yet
     * connected. (Without an offer the request must have NO body: an empty
     * JSON object is a "decoding_error". Both verified against the live API.)
     */
    newSession(offer?: SessionDescription) {
        return call('/sessions/new', 'POST', offer ? { sessionDescription: offer } : undefined);
    },

    /** Publish local tracks (with the client's offer) or subscribe to remote ones (no offer). */
    addTracks(cfSessionId: string, tracks: CfTrackRequest[], offer?: SessionDescription) {
        return call(`/sessions/${cfSessionId}/tracks/new`, 'POST', offer ? { sessionDescription: offer, tracks } : { tracks });
    },

    /** The client's answer after Cloudflare sent an offer (subscribe flow). */
    renegotiate(cfSessionId: string, answer: SessionDescription) {
        return call(`/sessions/${cfSessionId}/renegotiate`, 'PUT', { sessionDescription: answer });
    },

    /**
     * Stop tracks at the SFU. `force` closes without waiting for a fresh SDP from
     * the client, which is what revocation needs: the media stops even if the
     * student's browser does not cooperate.
     */
    closeTracks(cfSessionId: string, mids: string[], offer?: SessionDescription) {
        return call(`/sessions/${cfSessionId}/tracks/close`, 'PUT', {
            tracks: mids.map((mid) => ({ mid })),
            ...(offer ? { sessionDescription: offer, force: false } : { force: true }),
        });
    },
};

/* ------------------------------------------------------------------------ */
/* SDP inspection                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Media type of each mid in an SDP offer. Used so a student allowed to speak
 * cannot label a camera track "audio" to get it past the permission check.
 * (Camera vs screen share are both video and cannot be told apart from SDP.)
 */
export function midKinds(sdp: string): Map<string, 'audio' | 'video' | 'application'> {
    const kinds = new Map<string, 'audio' | 'video' | 'application'>();
    for (const section of sdp.split(/\r?\nm=/).slice(1)) {
        const type = section.split(' ')[0];
        const mid = /\r?\na=mid:(\S+)/.exec(section)?.[1];
        if (mid && (type === 'audio' || type === 'video' || type === 'application')) kinds.set(mid, type);
    }
    return kinds;
}
