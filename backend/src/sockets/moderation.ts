import type { Server, Socket } from 'socket.io';
import { ClassMember } from '../models/ClassMember';
import { ClassSession } from '../models/ClassSession';
import { PermissionGrant, grantView, type GrantValue, type MediaKind } from '../models/PermissionGrant';
import { AppError } from '../utils/errors';
import { effectivePermissions, parseRoomPatch, revokedKinds } from '../services/permissions';
import type { Realtime } from '../services/realtime';
import { sessionRoom, staffRoom, userChannel } from '../services/rooms';
import {
    actorContext,
    broadcastHands,
    loadGrant,
    readmitParticipant,
    removeParticipant,
    requireStaff,
} from '../services/roomService';
import { handle, sessionIdFrom, userIdFrom, type SocketData } from './util';

const GRANT_VALUES = new Set<GrantValue>(['allow', 'deny', null]);

/**
 * Host controls: room switches, per-student grants, mute, remove/readmit,
 * raised hands. Rules: docs/04-PERMISSIONS.md.
 */
export function registerModerationHandlers(io: Server, socket: Socket, rt: Realtime) {
    const data = socket.data as SocketData;

    /* -------- perm:set-room { sessionId, patch } (staff) ------------------ */
    socket.on('perm:set-room', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const ctx = await actorContext(sessionId, data.userId);
            requireStaff(ctx);

            const patch = parseRoomPatch((payload as { patch?: unknown })?.patch);
            if (!Object.keys(patch).length) throw new AppError(400, 'VALIDATION_ERROR', 'Nothing to change.');

            const before = ctx.session.permissions;
            const set = Object.fromEntries(Object.entries(patch).map(([k, v]) => [`permissions.${k}`, v]));
            const updated = await ClassSession.findOneAndUpdate({ _id: sessionId, open: true }, { $set: set }, { new: true });
            if (!updated) throw new AppError(409, 'SESSION_NOT_OPEN', 'This class session has ended.');

            io.to(sessionRoom(sessionId)).emit('perm:room-updated', { permissions: updated.permissions });

            // Stop media that is no longer allowed. Only people currently
            // publishing can be affected, so this is a handful, not 500.
            const publishers = [...new Set(rt.media.published(sessionId).map((t) => t.userId))];
            for (const userId of publishers) {
                const participant = rt.presence.get(sessionId, userId);
                if (!participant) continue;
                const grant = await loadGrant(sessionId, userId);
                const revoked = revokedKinds(
                    effectivePermissions(participant.role, before, grant),
                    effectivePermissions(participant.role, updated.permissions, grant),
                );
                if (revoked.length) await rt.media.forceStop(sessionId, userId, revoked, 'permission');
            }
            return { permissions: updated.permissions };
        }),
    );

    /* -------- perm:grant { sessionId, userId, audio?, video?, screen? } ----- */
    socket.on('perm:grant', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const targetId = userIdFrom(payload);
            const ctx = await actorContext(sessionId, data.userId);
            requireStaff(ctx);

            const target = await ClassMember.findOne({ classId: ctx.session.classId, userId: targetId }).select('role').lean();
            if (!target) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');
            if (target.role !== 'student') throw new AppError(400, 'VALIDATION_ERROR', 'Hosts and co-hosts already have every permission.');

            const src = payload as Partial<Record<MediaKind, unknown>>;
            const set: Partial<Record<MediaKind, GrantValue>> = {};
            for (const kind of ['audio', 'video', 'screen'] as MediaKind[]) {
                if (kind in src) {
                    if (!GRANT_VALUES.has(src[kind] as GrantValue)) throw new AppError(400, 'VALIDATION_ERROR', `${kind} must be allow, deny or null.`);
                    set[kind] = src[kind] as GrantValue;
                }
            }
            if (!Object.keys(set).length) throw new AppError(400, 'VALIDATION_ERROR', 'Nothing to change.');

            const before = await loadGrant(sessionId, targetId);
            const saved = await PermissionGrant.findOneAndUpdate(
                { sessionId, userId: targetId },
                { $set: { ...set, grantedBy: data.userId } },
                { upsert: true, new: true },
            );
            const after = grantView(saved);

            io.to(userChannel(targetId)).emit('perm:you', { sessionId, grant: after });
            io.to(staffRoom(sessionId)).emit('perm:grants', { userId: targetId, grant: after });

            // "Allow to speak" answers a raised hand.
            if (set.audio === 'allow' && rt.hands.lower(sessionId, targetId)) {
                io.to(userChannel(targetId)).emit('hand:you', { sessionId, raised: false });
                broadcastHands(rt, sessionId);
            }

            const room = ctx.session.permissions;
            const revoked = revokedKinds(effectivePermissions('student', room, before), effectivePermissions('student', room, after));
            if (revoked.length) await rt.media.forceStop(sessionId, targetId, revoked, 'permission');
            return { grant: after };
        }),
    );

    /* -------- participant:mute { sessionId, userId } (staff) --------------- */
    socket.on('participant:mute', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const targetId = userIdFrom(payload);
            const ctx = await actorContext(sessionId, data.userId);
            requireStaff(ctx);
            const target = rt.presence.get(sessionId, targetId);
            if (!target) throw new AppError(404, 'NOT_IN_SESSION', 'That person is not in the room.');
            if (target.role === 'host' && ctx.role !== 'host') throw new AppError(403, 'FORBIDDEN', 'Co-hosts cannot mute the host.');

            const stopped = await rt.media.forceStop(sessionId, targetId, ['audio'], 'muted');
            return { muted: stopped.length > 0 };
        }),
    );

    /* -------- participant:remove / participant:readmit (staff) ------------- */
    socket.on('participant:remove', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const ctx = await actorContext(sessionId, data.userId);
            await removeParticipant(rt, ctx, userIdFrom(payload));
            return {};
        }),
    );

    socket.on('participant:readmit', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const ctx = await actorContext(sessionId, data.userId);
            await readmitParticipant(ctx, userIdFrom(payload));
            return {};
        }),
    );

    /* -------- hand:raise / hand:lower ------------------------------------- */
    socket.on('hand:raise', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const me = rt.presence.get(sessionId, data.userId);
            if (!me) throw new AppError(403, 'NOT_IN_SESSION', 'Join the class first.');
            if (rt.hands.raise(sessionId, data.userId, me.fullName)) broadcastHands(rt, sessionId);
            io.to(userChannel(data.userId)).emit('hand:you', { sessionId, raised: true });
            return { raised: true };
        }),
    );

    // { sessionId, userId? }: your own hand, or (staff) someone else's.
    socket.on('hand:lower', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const requested = (payload as { userId?: unknown })?.userId;
            const targetId = requested ? userIdFrom(payload) : data.userId;
            if (targetId !== data.userId) requireStaff(await actorContext(sessionId, data.userId));

            if (rt.hands.lower(sessionId, targetId)) broadcastHands(rt, sessionId);
            io.to(userChannel(targetId)).emit('hand:you', { sessionId, raised: false });
            return { raised: false };
        }),
    );
}
