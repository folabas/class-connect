import type { Server, Socket } from 'socket.io';
import { ClassSession } from '../models/ClassSession';
import { AppError } from '../utils/errors';
import type { Realtime } from '../services/realtime';
import { sessionRoom, staffRoom } from '../services/rooms';
import { actorContext, departRoom, enterRoom, requireStaff } from '../services/roomService';
import { handle, sessionIdFrom, type SocketData } from './util';

/**
 * session:join / session:leave / session:lock, and disconnect bookkeeping.
 */
export function registerSessionHandlers(io: Server, socket: Socket, rt: Realtime) {
    const data = socket.data as SocketData;

    // { sessionId } -> ack { ok, state }
    socket.on('session:join', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const state = await enterRoom(rt, socket, sessionId, { userId: data.userId, fullName: data.fullName });
            return { state };
        }),
    );

    // { sessionId }
    socket.on('session:leave', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            await socket.leave(sessionRoom(sessionId));
            await socket.leave(staffRoom(sessionId));
            const gone = rt.presence.remove(sessionId, socket.id);
            if (gone) await departRoom(rt, sessionId, gone, new Date(), 'leave');
            return {};
        }),
    );

    // { sessionId, locked } (host / co-host)
    socket.on('session:lock', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const locked = Boolean((payload as { locked?: unknown })?.locked);
            requireStaff(await actorContext(sessionId, data.userId));

            const updated = await ClassSession.findOneAndUpdate({ _id: sessionId, open: true }, { $set: { locked } }, { new: true });
            if (!updated) throw new AppError(409, 'SESSION_NOT_OPEN', 'This class session has ended.');

            io.to(sessionRoom(sessionId)).emit('session:updated', { locked: updated.locked });
            return { locked: updated.locked };
        }),
    );

    socket.on('disconnect', (reason: string) => {
        // A ping timeout means the client went silent some time ago: close their
        // attendance when we last heard from them, not now. Anything else (tab
        // closed, network switch reported by the browser) is close enough to now.
        const timedOut = reason === 'ping timeout';
        const at = new Date(timedOut ? data.lastSeenAt : Date.now());
        for (const { sessionId, userId } of rt.presence.removeSocket(socket.id)) {
            void departRoom(rt, sessionId, userId, at, timedOut ? 'timeout' : 'disconnect').catch((error) =>
                console.error('Could not record departure:', error),
            );
        }
    });
}
