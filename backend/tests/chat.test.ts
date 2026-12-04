/**
 * Phase 5: chat. PRD R15-R17.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import {
    apiClient,
    connectDatabase,
    createLiveClass,
    disconnectDatabase,
    emitWithAck,
    joinRoom,
    resetDatabase,
    startTestServer,
    waitFor,
    type TestServer,
} from './helpers';
import { Message } from '../src/models/Message';

let server: TestServer;
let api: ReturnType<typeof apiClient>;
const sockets: Socket[] = [];

beforeAll(async () => {
    await connectDatabase();
    server = await startTestServer({ presenceFlushMs: 50 });
    api = apiClient(server.baseUrl);
});

afterAll(async () => {
    await server.close();
    await disconnectDatabase();
});

beforeEach(async () => {
    await resetDatabase();
});

afterEach(() => {
    while (sockets.length) sockets.pop()?.close();
});

async function room() {
    const live = await createLiveClass(api);
    const host = await joinRoom(server.baseUrl, live.host.token, live.sessionId, sockets);
    const student = await joinRoom(server.baseUrl, live.student.token, live.sessionId, sockets);
    return { live, hostSocket: host.socket, studentSocket: student.socket };
}

const send = (socket: Socket, sessionId: string, text: string) => emitWithAck(socket, 'chat:send', { sessionId, text });

describe('chat:send', () => {
    it('delivers a message to everyone and stores it', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const received = waitFor(hostSocket, 'chat:message');

        const ack = await send(studentSocket, live.sessionId, '  Is this on the exam?  ');

        expect(ack.ok).toBe(true);
        expect(await received).toMatchObject({
            userId: live.student.userId,
            senderName: 'Stu Dent',
            senderRole: 'student',
            text: 'Is this on the exam?',
            deleted: false,
        });
        expect(await Message.countDocuments({ sessionId: live.sessionId })).toBe(1);
    });

    it('rejects empty and over-long messages', async () => {
        const { live, studentSocket } = await room();
        expect(await send(studentSocket, live.sessionId, '   ')).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
        expect(await send(studentSocket, live.sessionId, 'x'.repeat(501))).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    });

    it('requires being in the room, and the class to be live', async () => {
        const live = await createLiveClass(api, { start: false });
        const { socket } = await joinRoom(server.baseUrl, live.student.token, live.sessionId, sockets);
        expect(await send(socket, live.sessionId, 'hello?')).toMatchObject({ ok: false, code: 'CHAT_DISABLED' });

        const other = await createLiveClass(api);
        expect(await send(socket, other.sessionId, 'sneaky')).toMatchObject({ ok: false, code: 'NOT_IN_SESSION' });
    });

    it('lets the host turn chat off for students only', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const off = await emitWithAck(hostSocket, 'perm:set-room', { sessionId: live.sessionId, patch: { studentChat: false } });
        expect(off.ok).toBe(true);

        expect(await send(studentSocket, live.sessionId, 'can I talk?')).toMatchObject({ ok: false, code: 'CHAT_DISABLED' });
        expect(await send(hostSocket, live.sessionId, 'Host can.')).toMatchObject({ ok: true });
    });

    it('enforces slow mode for students, with a retry hint', async () => {
        const { live, hostSocket, studentSocket } = await room();
        await emitWithAck(hostSocket, 'perm:set-room', { sessionId: live.sessionId, patch: { slowModeSeconds: 30 } });

        expect(await send(studentSocket, live.sessionId, 'first')).toMatchObject({ ok: true });
        const second = await send(studentSocket, live.sessionId, 'second');
        expect(second).toMatchObject({ ok: false, code: 'SLOW_MODE' });
        expect(second.retryAfterMs).toBeGreaterThan(25_000);

        // Staff are not slowed down.
        expect(await send(hostSocket, live.sessionId, 'a')).toMatchObject({ ok: true });
        expect(await send(hostSocket, live.sessionId, 'b')).toMatchObject({ ok: true });
    });

    it('rate limits bursts (3 quick messages, then wait)', async () => {
        const { live, studentSocket } = await room();
        const results = [];
        for (let i = 0; i < 4; i += 1) results.push(await send(studentSocket, live.sessionId, `msg ${i}`));

        expect(results.slice(0, 3).every((r) => r.ok)).toBe(true);
        expect(results[3]).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    });
});

describe('chat:delete', () => {
    it('lets staff hide a message for everyone; students cannot', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const sent = await send(studentSocket, live.sessionId, 'spam spam');
        const messageId = sent.message.id;

        expect(await emitWithAck(studentSocket, 'chat:delete', { messageId })).toMatchObject({ ok: false, code: 'FORBIDDEN' });

        const deleted = waitFor(studentSocket, 'chat:deleted');
        expect(await emitWithAck(hostSocket, 'chat:delete', { messageId })).toMatchObject({ ok: true });
        expect(await deleted).toEqual({ messageId });

        const history = await api(`/api/sessions/${live.sessionId}/messages`, { token: live.student.token });
        expect(history.body.data.messages[0]).toMatchObject({ id: messageId, text: null, deleted: true });
    });
});

describe('history', () => {
    it('includes recent messages in the join state and pages older ones', async () => {
        const { live, hostSocket } = await room();
        // Insert directly: the rate limiter is for people, not fixtures.
        const base = Date.now() - 100_000;
        await Message.insertMany(
            Array.from({ length: 60 }, (_, i) => ({
                sessionId: live.sessionId,
                userId: live.host.userId,
                senderName: 'Dr Host',
                senderRole: 'host',
                text: `note ${i}`,
                createdAt: new Date(base + i * 1000),
            })),
        );
        void hostSocket;

        const late = await joinRoom(server.baseUrl, live.student.token, live.sessionId, sockets);
        expect(late.state.chat.messages).toHaveLength(50);
        expect(late.state.chat.messages.at(-1).text).toBe('note 59');
        expect(late.state.chat.hasMore).toBe(true);

        const oldest = late.state.chat.messages[0].createdAt;
        const older = await api(`/api/sessions/${live.sessionId}/messages?before=${encodeURIComponent(oldest)}&limit=50`, {
            token: live.student.token,
        });
        expect(older.body.data.messages.map((m: any) => m.text)).toEqual(Array.from({ length: 10 }, (_, i) => `note ${i}`));
        expect(older.body.data.hasMore).toBe(false);
    });
});
