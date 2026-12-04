import type { Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../middleware/auth';
import type { MediaKind } from '../models/PermissionGrant';
import { canPublish } from '../services/permissions';
import { getRealtime } from '../services/realtime';
import { actorContext, loadGrant } from '../services/roomService';
import { AppError } from '../utils/errors';
import { sendData, sendError, zodFieldErrors } from '../utils/http';

/**
 * Signalling proxy to Cloudflare Realtime SFU (docs/02 section 2.3, ADR-002).
 * Only people currently in the room may touch media; publishing is gated by
 * the permission rules before anything reaches Cloudflare.
 */

const sdp = z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().min(10).max(200_000) });

const pushSchema = z.object({
    sessionDescription: sdp.refine((d) => d.type === 'offer', 'Expected an offer'),
    tracks: z
        .array(z.object({ mid: z.string().min(1).max(32), kind: z.enum(['audio', 'video', 'screen']) }))
        .min(1)
        .max(3),
});
const pullSchema = z.object({ tracks: z.array(z.object({ trackName: z.string().min(1).max(100) })).min(1).max(50) });
const answerSchema = z.object({ sessionDescription: sdp.refine((d) => d.type === 'answer', 'Expected an answer') });
const sessionSchema = z.object({ sessionDescription: sdp.refine((d) => d.type === 'offer', 'Expected an offer') });
const closeSchema = z.object({ mids: z.array(z.string().min(1).max(32)).min(1).max(50) });

async function inRoom(req: AuthRequest, requireLive = true) {
    const sessionId = String(req.params.id);
    const userId = req.user!.userId;
    const ctx = await actorContext(sessionId, userId);
    const rt = getRealtime(req.app);
    if (!rt.presence.isPresent(sessionId, userId)) throw new AppError(403, 'NOT_IN_SESSION', 'Join the class first.');
    if (requireLive && ctx.session.status !== 'live') {
        throw new AppError(409, 'SESSION_NOT_OPEN', 'Audio and video start when the host starts the class.');
    }
    return { sessionId, userId, ctx, rt };
}

function parse<T>(schema: z.ZodType<T>, body: unknown, res: Response): T | null {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Invalid media request.', zodFieldErrors(parsed.error));
        return null;
    }
    return parsed.data;
}

// POST /api/sessions/:id/media/session: a Cloudflare session for this browser's RTCPeerConnection.
// Body: { sessionDescription: offer }. The browser's initial offer (a data
// channel only) establishes the PeerConnection; returns Cloudflare's answer.
export async function createMediaSession(req: AuthRequest, res: Response): Promise<void> {
    const body = parse(sessionSchema, req.body, res);
    if (!body) return;
    const { sessionId, userId, rt } = await inRoom(req, false);
    sendData(res, 200, await rt.media.createPeer(sessionId, userId, body.sessionDescription));
}

// POST /api/sessions/:id/media/push { sessionDescription, tracks: [{ mid, kind }] }
export async function pushTracks(req: AuthRequest, res: Response): Promise<void> {
    const body = parse(pushSchema, req.body, res);
    if (!body) return;
    const { sessionId, userId, ctx, rt } = await inRoom(req);
    const grant = await loadGrant(sessionId, userId);
    const allowed = (kind: MediaKind) => canPublish(ctx.role, ctx.session.permissions, grant, kind);

    const result = await rt.media.publish(sessionId, userId, body.sessionDescription, body.tracks, allowed);
    sendData(res, 200, result);
}

// POST /api/sessions/:id/media/pull { tracks: [{ trackName }] }
export async function pullTracks(req: AuthRequest, res: Response): Promise<void> {
    const body = parse(pullSchema, req.body, res);
    if (!body) return;
    const { sessionId, userId, rt } = await inRoom(req);
    sendData(res, 200, await rt.media.subscribe(sessionId, userId, body.tracks));
}

// PUT /api/sessions/:id/media/renegotiate { sessionDescription: answer }
export async function renegotiate(req: AuthRequest, res: Response): Promise<void> {
    const body = parse(answerSchema, req.body, res);
    if (!body) return;
    const { sessionId, userId, rt } = await inRoom(req);
    await rt.media.renegotiate(sessionId, userId, body.sessionDescription);
    sendData(res, 200, { ok: true });
}

// POST /api/sessions/:id/media/close { mids }
export async function closeTracks(req: AuthRequest, res: Response): Promise<void> {
    const body = parse(closeSchema, req.body, res);
    if (!body) return;
    const { sessionId, userId, rt } = await inRoom(req, false);
    await rt.media.closeOwn(sessionId, userId, body.mids);
    sendData(res, 200, { ok: true });
}
