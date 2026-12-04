/**
 * Entering, leaving and being removed from a live room. Ties presence,
 * attendance, raised hands and media together so every path (leave button,
 * dropped connection, removal, class end) does the same bookkeeping.
 */

import mongoose from 'mongoose';
import type { Socket } from 'socket.io';
import { AttendanceRecord, type SegmentEndReason } from '../models/Attendance';
import { ClassModel } from '../models/Class';
import { ClassMember, isStaff, type ClassRole } from '../models/ClassMember';
import { ClassSession, type IClassSession } from '../models/ClassSession';
import { Message, serializeMessage } from '../models/Message';
import { PermissionGrant, grantView, type GrantView } from '../models/PermissionGrant';
import { AppError } from '../utils/errors';
import { closeAttendance, openAttendance } from './attendance';
import { isSfuConfigured } from './cloudflareSfu';
import { trackView } from './media';
import { effectivePermissions } from './permissions';
import type { Realtime } from './realtime';
import { sessionRoom, staffRoom, userChannel } from './rooms';
import { serializeSession } from './sessionService';

export const RECENT_MESSAGES = 50;

export interface ActorContext {
    session: IClassSession;
    role: ClassRole;
}

/** Loads an open session and the caller's role in its class, or throws. */
export async function actorContext(sessionId: string, userId: string): Promise<ActorContext> {
    if (!mongoose.isValidObjectId(sessionId)) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found.');
    const session = await ClassSession.findById(sessionId);
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found.');
    if (!session.open) throw new AppError(409, 'SESSION_NOT_OPEN', 'This class session has ended.');
    const member = await ClassMember.findOne({ classId: session.classId, userId }).select('role').lean();
    if (!member) throw new AppError(403, 'NOT_A_MEMBER', 'Join this class first.');
    return { session, role: member.role };
}

export function requireStaff(ctx: ActorContext) {
    if (!isStaff(ctx.role)) throw new AppError(403, 'FORBIDDEN', 'Only the host or a co-host can do that.');
}

export async function loadGrant(sessionId: string, userId: string): Promise<GrantView> {
    return grantView(await PermissionGrant.findOne({ sessionId, userId }).lean());
}

/** Join a socket to a live room and return everything the client needs to render it. */
export async function enterRoom(rt: Realtime, socket: Socket, sessionId: string, user: { userId: string; fullName: string }) {
    const { session, role } = await actorContext(sessionId, user.userId);
    const { userId, fullName } = user;
    const staff = isStaff(role);
    const alreadyHere = rt.presence.isPresent(sessionId, userId);

    if (session.removedUserIds.some((id) => id.toString() === userId)) {
        throw new AppError(403, 'REMOVED_FROM_SESSION', 'The host removed you from this class session.');
    }
    // Locked rooms still readmit anyone who was here before (dropped connection).
    if (session.locked && !staff && !alreadyHere && !(await AttendanceRecord.exists({ sessionId, userId }))) {
        throw new AppError(403, 'ROOM_LOCKED', 'The host has locked this class.');
    }
    if (!staff && !alreadyHere) {
        const cls = await ClassModel.findById(session.classId).select('maxParticipants').lean();
        if (cls && rt.presence.count(sessionId) >= cls.maxParticipants) {
            throw new AppError(403, 'ROOM_FULL', 'This class is full.');
        }
    }

    await socket.join(sessionRoom(sessionId));
    if (staff) await socket.join(staffRoom(sessionId));
    const first = rt.presence.add(sessionId, socket.id, { userId, fullName, role });
    if (first) await openAttendance(sessionId, userId, role);

    const [grant, recent, grants] = await Promise.all([
        loadGrant(sessionId, userId),
        Message.find({ sessionId }).sort({ createdAt: -1 }).limit(RECENT_MESSAGES).lean(),
        staff ? PermissionGrant.find({ sessionId }).lean() : Promise.resolve([]),
    ]);

    return {
        session: serializeSession(session),
        you: {
            userId,
            fullName,
            role,
            grant,
            permissions: effectivePermissions(role, session.permissions, grant),
            handRaised: rt.hands.isRaised(sessionId, userId),
        },
        participants: rt.presence.list(sessionId),
        count: rt.presence.count(sessionId),
        chat: { messages: recent.reverse().map(serializeMessage), hasMore: recent.length === RECENT_MESSAGES },
        media: { enabled: isSfuConfigured(), tracks: rt.media.published(sessionId).map(trackView) },
        ...(staff
            ? {
                  staff: {
                      hands: rt.hands.list(sessionId),
                      grants: Object.fromEntries(grants.map((g) => [g.userId.toString(), grantView(g)])),
                  },
              }
            : {}),
    };
}

export function broadcastHands(rt: Realtime, sessionId: string) {
    rt.io.to(staffRoom(sessionId)).emit('hand:queue', { hands: rt.hands.list(sessionId) });
}

/** A user's last socket left the room (or they were removed). */
export async function departRoom(rt: Realtime, sessionId: string, userId: string, at: Date, reason: SegmentEndReason) {
    await closeAttendance(sessionId, userId, at, reason);
    if (rt.hands.lower(sessionId, userId)) broadcastHands(rt, sessionId);
    await rt.media.dropUser(sessionId, userId);
}

/** Host/co-host removes someone: out now, refused on rejoin until readmitted. */
export async function removeParticipant(rt: Realtime, ctx: ActorContext, targetId: string) {
    requireStaff(ctx);
    const sessionId = ctx.session._id.toString();
    if (!mongoose.isValidObjectId(targetId)) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');

    const target = await ClassMember.findOne({ classId: ctx.session.classId, userId: targetId }).select('role').lean();
    if (!target) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');
    // Co-hosts cannot remove the host or other co-hosts; nobody removes the host.
    if (target.role === 'host' || (ctx.role === 'cohost' && target.role === 'cohost')) {
        throw new AppError(403, 'FORBIDDEN', 'You cannot remove that person.');
    }

    await ClassSession.updateOne({ _id: sessionId }, { $addToSet: { removedUserIds: targetId } });

    rt.io.to(userChannel(targetId)).emit('session:removed', { sessionId });
    rt.io.in(userChannel(targetId)).socketsLeave([sessionRoom(sessionId), staffRoom(sessionId)]);
    const hadSockets = rt.presence.removeUser(sessionId, targetId).length > 0;
    if (hadSockets) await departRoom(rt, sessionId, targetId, new Date(), 'removed');
}

/** Undo a removal. */
export async function readmitParticipant(ctx: ActorContext, targetId: string) {
    requireStaff(ctx);
    if (!mongoose.isValidObjectId(targetId)) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');
    await ClassSession.updateOne({ _id: ctx.session._id }, { $pull: { removedUserIds: new mongoose.Types.ObjectId(targetId) } });
}
