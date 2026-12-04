import mongoose from 'mongoose';
import type { Server, Socket } from 'socket.io';
import { isStaff } from '../models/ClassMember';
import { ClassSession } from '../models/ClassSession';
import { MAX_MESSAGE_LENGTH, Message, serializeMessage } from '../models/Message';
import { AppError } from '../utils/errors';
import type { Realtime } from '../services/realtime';
import { sessionRoom } from '../services/rooms';
import { actorContext, requireStaff } from '../services/roomService';
import { handle, RetryError, sessionIdFrom, type SocketData } from './util';

/**
 * chat:send / chat:delete. Rules: PRD R15-R17, docs/04 (studentChat, slow mode).
 */
export function registerChatHandlers(io: Server, socket: Socket, rt: Realtime) {
    const data = socket.data as SocketData;

    // { sessionId, text } -> ack { ok, message }
    socket.on('chat:send', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const sessionId = sessionIdFrom(payload);
            const text = String((payload as { text?: unknown })?.text ?? '').trim();
            if (!text) throw new AppError(400, 'VALIDATION_ERROR', 'Message is empty.');
            if (text.length > MAX_MESSAGE_LENGTH) {
                throw new AppError(400, 'VALIDATION_ERROR', `Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
            }

            // Presence carries the role, so a message costs one small read, not a
            // membership query as well.
            const me = rt.presence.get(sessionId, data.userId);
            if (!me) throw new AppError(403, 'NOT_IN_SESSION', 'Join the class to chat.');

            const session = await ClassSession.findById(sessionId).select('open status permissions').lean();
            if (!session?.open) throw new AppError(409, 'SESSION_NOT_OPEN', 'This class session has ended.');
            if (session.status !== 'live') throw new AppError(403, 'CHAT_DISABLED', 'Chat opens when the class starts.');

            const staff = isStaff(me.role);
            if (!staff && !session.permissions.studentChat) {
                throw new AppError(403, 'CHAT_DISABLED', 'The host has turned off chat for students.');
            }

            const slowMode = staff ? 0 : session.permissions.slowModeSeconds;
            const waitMs = rt.chatLimiter.take(sessionId, data.userId, slowMode);
            if (waitMs > 0) {
                throw slowMode > 0
                    ? new RetryError('SLOW_MODE', `Slow mode is on: wait ${Math.ceil(waitMs / 1000)}s.`, waitMs)
                    : new RetryError('RATE_LIMITED', 'You are sending messages too fast.', waitMs);
            }

            const message = await Message.create({
                sessionId,
                userId: data.userId,
                senderName: me.fullName,
                senderRole: me.role,
                text,
            });
            const view = serializeMessage(message);
            io.to(sessionRoom(sessionId)).emit('chat:message', view);
            return { message: view };
        }),
    );

    // { messageId } (host / co-host)
    socket.on('chat:delete', (payload: unknown, ack: unknown) =>
        handle(ack, async () => {
            const messageId = String((payload as { messageId?: unknown })?.messageId ?? '');
            if (!mongoose.isValidObjectId(messageId)) throw new AppError(404, 'NOT_FOUND', 'Message not found.');
            const message = await Message.findById(messageId).select('sessionId');
            if (!message) throw new AppError(404, 'NOT_FOUND', 'Message not found.');

            const sessionId = message.sessionId.toString();
            requireStaff(await actorContext(sessionId, data.userId));
            await Message.updateOne({ _id: messageId }, { $set: { deletedBy: data.userId } });
            io.to(sessionRoom(sessionId)).emit('chat:deleted', { messageId });
            return {};
        }),
    );
}
