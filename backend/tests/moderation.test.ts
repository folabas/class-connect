/**
 * Phase 4: room switches, per-student grants, raised hands, remove/readmit.
 * (Media force-stop on revocation is covered in media.test.ts.)
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import {
    addStudent,
    apiClient,
    collect,
    connectDatabase,
    createLiveClass,
    disconnectDatabase,
    emitWithAck,
    joinRoom,
    openSocket,
    resetDatabase,
    startTestServer,
    wait,
    waitFor,
    type TestServer,
} from './helpers';
import { AttendanceSegment } from '../src/models/Attendance';
import { ClassSession } from '../src/models/ClassSession';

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
    return { live, hostSocket: host.socket, studentSocket: student.socket, studentState: student.state, hostState: host.state };
}

describe('join state', () => {
    it('tells students their permissions (default: receive only) and gives staff the hand queue', async () => {
        const { studentState, hostState } = await room();
        expect(studentState.you.permissions).toEqual({ audio: false, video: false, screen: false, chat: true });
        expect(studentState.you.grant).toEqual({ audio: null, video: null, screen: null });
        expect(studentState.staff).toBeUndefined();

        expect(hostState.you.permissions).toEqual({ audio: true, video: true, screen: true, chat: true });
        expect(hostState.staff).toEqual({ hands: [], grants: {} });
        expect(hostState.media.enabled).toBe(false); // no SFU keys under test
    });
});

describe('perm:set-room', () => {
    it('lets staff change switches and tells the whole room', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const update = waitFor(studentSocket, 'perm:room-updated');

        const ack = await emitWithAck(hostSocket, 'perm:set-room', {
            sessionId: live.sessionId,
            patch: { studentVideo: true, slowModeSeconds: 999, bogus: true },
        });

        expect(ack.ok).toBe(true);
        expect((await update).permissions).toMatchObject({ studentVideo: true, studentAudio: false, slowModeSeconds: 300 });
        expect((await ClassSession.findById(live.sessionId).lean())?.permissions.studentVideo).toBe(true);
    });

    it('refuses students and empty patches', async () => {
        const { live, hostSocket, studentSocket } = await room();
        expect(await emitWithAck(studentSocket, 'perm:set-room', { sessionId: live.sessionId, patch: { studentAudio: true } })).toMatchObject({
            ok: false,
            code: 'FORBIDDEN',
        });
        expect(await emitWithAck(hostSocket, 'perm:set-room', { sessionId: live.sessionId, patch: {} })).toMatchObject({
            ok: false,
            code: 'VALIDATION_ERROR',
        });
    });
});

describe('perm:grant and raised hands', () => {
    it('raise hand -> staff see the queue -> allow to speak lowers the hand and grants audio', async () => {
        const { live, hostSocket, studentSocket } = await room();

        const queue = waitFor(hostSocket, 'hand:queue');
        expect(await emitWithAck(studentSocket, 'hand:raise', { sessionId: live.sessionId })).toMatchObject({ ok: true, raised: true });
        expect((await queue).hands).toEqual([expect.objectContaining({ userId: live.student.userId, fullName: 'Stu Dent' })]);

        const you = waitFor(studentSocket, 'perm:you');
        const handYou = collect(studentSocket, 'hand:you', 300);
        const cleared = waitFor(hostSocket, 'hand:queue');
        const grant = await emitWithAck(hostSocket, 'perm:grant', { sessionId: live.sessionId, userId: live.student.userId, audio: 'allow' });

        expect(grant).toMatchObject({ ok: true, grant: { audio: 'allow', video: null, screen: null } });
        expect((await you).grant.audio).toBe('allow');
        expect((await cleared).hands).toEqual([]);
        expect((await handYou).at(-1)).toMatchObject({ raised: false });
    });

    it('does not show the hand queue to other students', async () => {
        const { live, studentSocket } = await room();
        const other = await addStudent(api, live);
        const otherRoom = await joinRoom(server.baseUrl, other.token, live.sessionId, sockets);

        const seen = collect(otherRoom.socket, 'hand:queue', 300);
        await emitWithAck(studentSocket, 'hand:raise', { sessionId: live.sessionId });
        expect(await seen).toEqual([]);
    });

    it('lets a student lower their own hand, and staff lower anyone\'s; students cannot lower others', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const other = await addStudent(api, live);
        const otherRoom = await joinRoom(server.baseUrl, other.token, live.sessionId, sockets);

        await emitWithAck(studentSocket, 'hand:raise', { sessionId: live.sessionId });
        expect(await emitWithAck(otherRoom.socket, 'hand:lower', { sessionId: live.sessionId, userId: live.student.userId })).toMatchObject({
            ok: false,
            code: 'FORBIDDEN',
        });
        expect(await emitWithAck(hostSocket, 'hand:lower', { sessionId: live.sessionId, userId: live.student.userId })).toMatchObject({ ok: true });
        expect(server.realtime.hands.list(live.sessionId)).toEqual([]);
    });

    it('validates grants', async () => {
        const { live, hostSocket, studentSocket } = await room();
        expect(await emitWithAck(studentSocket, 'perm:grant', { sessionId: live.sessionId, userId: live.student.userId, audio: 'allow' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
        expect(await emitWithAck(hostSocket, 'perm:grant', { sessionId: live.sessionId, userId: live.student.userId, audio: 'yes please' })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
        expect(await emitWithAck(hostSocket, 'perm:grant', { sessionId: live.sessionId, userId: live.host.userId, audio: 'allow' })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    });

    it('lowers a raised hand when the student leaves', async () => {
        const { live, studentSocket } = await room();
        await emitWithAck(studentSocket, 'hand:raise', { sessionId: live.sessionId });
        studentSocket.close();
        await wait(200);
        expect(server.realtime.hands.list(live.sessionId)).toEqual([]);
    });
});

describe('participant:remove / readmit', () => {
    it('removes a student now, records it, and refuses them until readmitted', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const removed = waitFor(studentSocket, 'session:removed');
        const left = waitFor(hostSocket, 'participants:delta', 1000);

        expect(await emitWithAck(hostSocket, 'participant:remove', { sessionId: live.sessionId, userId: live.student.userId })).toMatchObject({ ok: true });
        expect(await removed).toEqual({ sessionId: live.sessionId });
        await left;
        expect(server.realtime.presence.isPresent(live.sessionId, live.student.userId)).toBe(false);
        expect((await AttendanceSegment.findOne({ sessionId: live.sessionId, userId: live.student.userId }).lean())?.endReason).toBe('removed');

        const again = await openSocket(server.baseUrl, live.student.token);
        sockets.push(again.socket);
        expect(await emitWithAck(again.socket, 'session:join', { sessionId: live.sessionId })).toMatchObject({ ok: false, code: 'REMOVED_FROM_SESSION' });

        expect(await emitWithAck(hostSocket, 'participant:readmit', { sessionId: live.sessionId, userId: live.student.userId })).toMatchObject({ ok: true });
        expect(await emitWithAck(again.socket, 'session:join', { sessionId: live.sessionId })).toMatchObject({ ok: true });
    });

    it('does not let co-hosts remove the host or other co-hosts, or students remove anyone', async () => {
        const { live, hostSocket, studentSocket } = await room();
        const other = await addStudent(api, live);
        await api(`/api/classes/${live.cls.id}/cohosts/${live.student.userId}`, { method: 'PUT', token: live.host.token });
        await api(`/api/classes/${live.cls.id}/cohosts/${other.userId}`, { method: 'PUT', token: live.host.token });

        expect(await emitWithAck(studentSocket, 'participant:remove', { sessionId: live.sessionId, userId: live.host.userId })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
        expect(await emitWithAck(studentSocket, 'participant:remove', { sessionId: live.sessionId, userId: other.userId })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
        void hostSocket;

        // A plain student cannot remove anyone.
        await api(`/api/classes/${live.cls.id}/cohosts/${live.student.userId}`, { method: 'DELETE', token: live.host.token });
        expect(await emitWithAck(studentSocket, 'participant:remove', { sessionId: live.sessionId, userId: other.userId })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    });
});

describe('participant:mute', () => {
    it('is staff-only and reports whether anything was muted', async () => {
        const { live, hostSocket, studentSocket } = await room();
        expect(await emitWithAck(hostSocket, 'participant:mute', { sessionId: live.sessionId, userId: live.student.userId })).toMatchObject({ ok: true, muted: false });
        expect(await emitWithAck(studentSocket, 'participant:mute', { sessionId: live.sessionId, userId: live.host.userId })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    });
});
