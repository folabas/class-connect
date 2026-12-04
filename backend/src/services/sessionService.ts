/**
 * Session lifecycle: lobby (waiting) -> live -> ended, or waiting -> cancelled.
 * See docs/03-DATA-MODEL.md (ClassSession) and ADR-007.
 *
 * "At most one open session per class" is enforced by a partial unique index,
 * not by read-then-write checks: two students opening the lobby at the same
 * instant both try to insert, one wins, the other re-reads the winner.
 */

import type { Types } from 'mongoose';
import { ClassSession, type IClassSession } from '../models/ClassSession';
import type { IClass } from '../models/Class';
import { AppError, isDuplicateKey } from '../utils/errors';
import { sessionRoom, staffRoom } from './rooms';
import type { Realtime } from './realtime';
import { closeAllForSession } from './attendance';

/** A waiting lobby the host never starts is cancelled after this long (ADR-007). */
export const LOBBY_TIMEOUT_MS = 3 * 60 * 60 * 1000;

export interface SessionView {
    id: string;
    classId: string;
    status: IClassSession['status'];
    openedAt: Date;
    startedAt: Date | null;
    endedAt: Date | null;
    endedReason: IClassSession['endedReason'];
    locked: boolean;
    permissions: IClassSession['permissions'];
    peakParticipants: number;
}

export function serializeSession(session: IClassSession): SessionView {
    return {
        id: session._id.toString(),
        classId: session.classId.toString(),
        status: session.status,
        openedAt: session.openedAt,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        endedReason: session.endedReason,
        locked: session.locked,
        permissions: session.permissions,
        peakParticipants: session.peakParticipants,
    };
}

export function findOpenSession(classId: Types.ObjectId | string) {
    return ClassSession.findOne({ classId, open: true });
}

/** Insert a new open session, or return the one that beat us to it. */
async function insertOpenSession(cls: IClass, fields: Partial<IClassSession>): Promise<IClassSession> {
    try {
        return await ClassSession.create({
            classId: cls._id,
            open: true,
            permissions: { ...cls.defaultPermissions },
            ...fields,
        });
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const winner = await findOpenSession(cls._id);
        if (!winner) throw error; // closed again in between; vanishingly rare
        return winner;
    }
}

/** Any member: return the open session, creating a waiting lobby if there is none. */
export async function openLobby(cls: IClass): Promise<IClassSession> {
    const existing = await findOpenSession(cls._id);
    if (existing) return existing;
    return insertOpenSession(cls, { status: 'waiting', openedAt: new Date() });
}

/** Host only (checked by caller): waiting -> live, or straight to live with no lobby. */
export async function startSession(cls: IClass, userId: string, rt: Realtime, attempt = 0): Promise<IClassSession> {
    const now = new Date();

    // 1. A lobby is waiting: flip it to live atomically.
    let session: IClassSession | null = await ClassSession.findOneAndUpdate(
        { classId: cls._id, open: true, status: 'waiting' },
        { $set: { status: 'live', startedAt: now, startedBy: userId } },
        { new: true },
    );

    // 2. No lobby: start a live session directly.
    if (!session) {
        const result = await insertOpenSession(cls, {
            status: 'live',
            openedAt: now,
            startedAt: now,
            startedBy: userId as unknown as Types.ObjectId,
        });
        if (result.status === 'waiting' && attempt === 0) {
            // A student opened the lobby between steps 1 and 2: start that one.
            return startSession(cls, userId, rt, attempt + 1);
        }
        // Someone else's session won the insert and is already live.
        const ours = result.status === 'live' && result.startedAt?.getTime() === now.getTime();
        if (!ours) throw new AppError(409, 'SESSION_ALREADY_LIVE', 'This class is already live.');
        session = result;
    }

    rt.io.to(sessionRoom(session._id.toString())).emit('session:updated', {
        status: session.status,
        startedAt: session.startedAt,
    });
    return session;
}

/** Close a session and tell everyone in it. Returns null if it was already closed. */
async function closeSession(
    sessionId: string,
    status: 'ended' | 'cancelled',
    reason: 'host_ended' | 'not_started_timeout',
    rt: Realtime,
): Promise<IClassSession | null> {
    const closed = await ClassSession.findOneAndUpdate(
        { _id: sessionId, open: true },
        { $set: { status, open: false, endedAt: new Date(), endedReason: reason } },
        { new: true },
    );
    if (!closed) return null;

    // Attendance stops counting at the end time, for everyone still inside.
    await closeAllForSession(sessionId, closed.endedAt ?? new Date());

    const room = sessionRoom(sessionId);
    rt.io.to(room).emit('session:ended', serializeSession(closed));
    rt.io.in(room).socketsLeave([room, staffRoom(sessionId)]);
    rt.presence.clear(sessionId);
    rt.hands.clear(sessionId);
    rt.chatLimiter.forgetSession(sessionId);
    // Clients close their peer connections on session:ended; Cloudflare expires
    // the sessions. Forget the registry so nothing new can be pulled.
    rt.media.clearSession(sessionId);
    return closed;
}

/** Host only (checked by caller). */
export async function endSession(sessionId: string, rt: Realtime): Promise<IClassSession> {
    const closed = await closeSession(sessionId, 'ended', 'host_ended', rt);
    if (!closed) throw new AppError(409, 'SESSION_NOT_OPEN', 'This session has already ended.');
    return closed;
}

/** Cancel lobbies that were never started. Run periodically; returns how many. */
export async function cancelStaleLobbies(rt: Realtime, now = new Date(), timeoutMs = LOBBY_TIMEOUT_MS): Promise<number> {
    const stale = await ClassSession.find({
        status: 'waiting',
        open: true,
        openedAt: { $lt: new Date(now.getTime() - timeoutMs) },
    }).select('_id');

    let cancelled = 0;
    for (const { _id } of stale) {
        if (await closeSession(_id.toString(), 'cancelled', 'not_started_timeout', rt)) cancelled += 1;
    }
    return cancelled;
}

/** Starts the stale-lobby sweeper. Not started by createApp(), so tests stay in control. */
export function startLobbySweeper(rt: Realtime, everyMs = 5 * 60 * 1000): NodeJS.Timeout {
    const timer = setInterval(() => {
        cancelStaleLobbies(rt)
            .then((n) => n && console.log(`Cancelled ${n} lobby session(s) the host never started`))
            .catch((error) => console.error('Lobby sweeper failed:', error));
    }, everyMs);
    timer.unref();
    return timer;
}
