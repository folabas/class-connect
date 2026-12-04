/**
 * Socket.IO gateway.
 *
 * Identity comes from the JWT in the handshake, never from an emit payload:
 * trusting a client-supplied userId would let any socket impersonate anyone.
 * Every privileged event re-checks the sender's role in the database.
 *
 * Events: docs/06-API-AND-EVENTS.md section 6.2.
 */

import type { Server, Socket } from 'socket.io';
import { verifyToken } from '../utils/jwt';
import { User } from '../models/User';
import type { Realtime } from '../services/realtime';
import { userChannel } from '../services/rooms';
import { registerSessionHandlers } from './session';
import { registerChatHandlers } from './chat';
import { registerModerationHandlers } from './moderation';
import type { SocketData } from './util';

export { userChannel };
export type { SocketData };

const EVENT_BURST = 30;
const EVENTS_PER_SECOND = 10;

export function registerSocketHandlers(io: Server, rt: Realtime): void {
    io.use(async (socket, next) => {
        try {
            const token =
                (socket.handshake.auth?.token as string | undefined) ??
                socket.handshake.headers.authorization?.replace(/^Bearer /, '');

            if (!token) return next(new Error('Authentication required'));

            const payload = verifyToken(token);
            const user = await User.findById(payload.userId).select('_id fullName email');
            if (!user) return next(new Error('Account no longer exists'));

            const data = socket.data as SocketData;
            data.userId = user._id.toString();
            data.email = user.email;
            data.fullName = user.fullName;
            data.lastSeenAt = Date.now();
            next();
        } catch {
            next(new Error('Invalid or expired token'));
        }
    });

    io.on('connection', (socket: Socket) => {
        const data = socket.data as SocketData;
        socket.join(userChannel(data.userId));
        socket.emit('session:hello', { userId: data.userId, fullName: data.fullName });

        // Every packet, including the automatic ping replies, proves the client
        // is alive. Used to close attendance at the right moment on a timeout.
        socket.conn.on('packet', () => {
            data.lastSeenAt = Date.now();
        });

        // Flood protection: a token bucket per connection (burst 30, 10/s).
        // Legitimate clients send a few events a minute; a script spamming
        // joins or hand raises gets its events dropped. Errors passed to next()
        // only surface on the server, so the client is answered via its ack.
        let tokens = EVENT_BURST;
        let refilledAt = Date.now();
        socket.use((packet, next) => {
            const now = Date.now();
            tokens = Math.min(EVENT_BURST, tokens + ((now - refilledAt) / 1000) * EVENTS_PER_SECOND);
            refilledAt = now;
            if (tokens < 1) {
                const ack = packet[packet.length - 1];
                if (typeof ack === 'function') {
                    ack({ ok: false, code: 'RATE_LIMITED', message: 'Too many actions at once. Please slow down.' });
                }
                return; // dropped
            }
            tokens -= 1;
            next();
        });

        registerSessionHandlers(io, socket, rt);
        registerChatHandlers(io, socket, rt);
        registerModerationHandlers(io, socket, rt);
    });
}
