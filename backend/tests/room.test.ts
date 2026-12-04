/**
 * Phase 2: the live room over Socket.IO. Done-criterion: two people can see each
 * other join/leave a live session, and ending the session reaches everyone.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import {
    apiClient,
    collect,
    connectDatabase,
    disconnectDatabase,
    emitWithAck,
    openSocket,
    registerUser,
    resetDatabase,
    startTestServer,
    wait,
    waitFor,
    type TestServer,
} from './helpers';
import { ClassModel } from '../src/models/Class';
import { ClassMember } from '../src/models/ClassMember';
import { ClassSession } from '../src/models/ClassSession';

const FLUSH_MS = 50;

let server: TestServer;
let api: ReturnType<typeof apiClient>;
const sockets: Socket[] = [];

beforeAll(async () => {
    await connectDatabase();
    await Promise.all([ClassModel.init(), ClassMember.init(), ClassSession.init()]);
    server = await startTestServer({ presenceFlushMs: FLUSH_MS });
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

async function connect(token: string): Promise<Socket> {
    const { socket, error } = await openSocket(server.baseUrl, token);
    if (error) throw new Error(error);
    sockets.push(socket);
    return socket;
}

/** Host + student in a class with a live session. */
async function liveClass() {
    const host = await registerUser(api, { fullName: 'Dr Host' });
    const student = await registerUser(api, { fullName: 'Stu Dent' });
    const created = await api('/api/classes', { method: 'POST', token: host.token, body: { title: 'Algorithms' } });
    const cls = created.body.data.class;
    await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: student.token });
    const live = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
    return { host, student, cls, sessionId: live.body.data.session.id as string };
}

const join = (socket: Socket, sessionId: string) => emitWithAck(socket, 'session:join', { sessionId });

describe('session:join', () => {
    it('returns the room state with the joiner listed', async () => {
        const { host, sessionId } = await liveClass();
        const socket = await connect(host.token);

        const result = await join(socket, sessionId);

        expect(result.ok).toBe(true);
        expect(result.state.session).toMatchObject({ id: sessionId, status: 'live', locked: false });
        expect(result.state.you).toMatchObject({ userId: host.userId, role: 'host' });
        expect(result.state.participants).toEqual([expect.objectContaining({ userId: host.userId, fullName: 'Dr Host', role: 'host' })]);
        expect(result.state.count).toBe(1);
    });

    it('refuses non-members, unknown sessions and ended sessions', async () => {
        const { host, sessionId } = await liveClass();
        const outsider = await registerUser(api);
        const outsiderSocket = await connect(outsider.token);

        expect(await join(outsiderSocket, sessionId)).toMatchObject({ ok: false, code: 'NOT_A_MEMBER' });
        expect(await join(outsiderSocket, 'not-an-id')).toMatchObject({ ok: false, code: 'SESSION_NOT_FOUND' });

        await api(`/api/sessions/${sessionId}/end`, { method: 'POST', token: host.token });
        const hostSocket = await connect(host.token);
        expect(await join(hostSocket, sessionId)).toMatchObject({ ok: false, code: 'SESSION_NOT_OPEN' });
    });
});

describe('participant updates', () => {
    it('tells people already inside when someone joins and leaves', async () => {
        const { host, student, sessionId } = await liveClass();
        const hostSocket = await connect(host.token);
        await join(hostSocket, sessionId);
        await wait(FLUSH_MS * 3); // let the host's own join flush first

        const studentSocket = await connect(student.token);
        const joined = waitFor(hostSocket, 'participants:delta');
        await join(studentSocket, sessionId);
        expect(await joined).toMatchObject({
            joined: [expect.objectContaining({ userId: student.userId, fullName: 'Stu Dent', role: 'student' })],
            left: [],
            count: 2,
        });

        const left = waitFor(hostSocket, 'participants:delta');
        studentSocket.close();
        expect(await left).toMatchObject({ joined: [], left: [student.userId], count: 1 });
    });

    it('batches a burst of arrivals into one update', async () => {
        const { host, cls, sessionId } = await liveClass();
        const hostSocket = await connect(host.token);
        await join(hostSocket, sessionId);
        await wait(FLUSH_MS * 3);

        const students = await Promise.all(
            Array.from({ length: 8 }, async () => {
                const s = await registerUser(api);
                await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: s.token });
                return connect(s.token);
            }),
        );

        const deltas = collect(hostSocket, 'participants:delta', FLUSH_MS * 6);
        await Promise.all(students.map((s) => join(s, sessionId)));
        const received = await deltas;

        const announced = received.flatMap((d) => d.joined);
        expect(announced).toHaveLength(8);
        expect(received.length).toBeLessThan(8); // batched, not one message per arrival
        expect(received.at(-1).count).toBe(9);
    });

    it('counts one person on two tabs once, and only announces leaving when the last tab closes', async () => {
        const { host, student, sessionId } = await liveClass();
        const hostSocket = await connect(host.token);
        await join(hostSocket, sessionId);
        await wait(FLUSH_MS * 3);

        const tab1 = await connect(student.token);
        const tab2 = await connect(student.token);
        await join(tab1, sessionId);
        const second = await join(tab2, sessionId);
        expect(second.state.count).toBe(2);

        await wait(FLUSH_MS * 3);
        const afterFirstClose = collect(hostSocket, 'participants:delta', FLUSH_MS * 4);
        tab1.close();
        expect((await afterFirstClose).flatMap((d) => d.left)).toEqual([]);

        const afterLastClose = waitFor(hostSocket, 'participants:delta');
        tab2.close();
        expect(await afterLastClose).toMatchObject({ left: [student.userId], count: 1 });
    });
});

describe('lock', () => {
    it('lets staff lock the room; new students are refused, returning students readmitted', async () => {
        const { host, student, cls, sessionId } = await liveClass();
        const newcomer = await registerUser(api);
        await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: newcomer.token });

        const hostSocket = await connect(host.token);
        const studentSocket = await connect(student.token);
        await join(hostSocket, sessionId);
        await join(studentSocket, sessionId);

        const updated = waitFor(studentSocket, 'session:updated');
        expect(await emitWithAck(hostSocket, 'session:lock', { sessionId, locked: true })).toMatchObject({ ok: true, locked: true });
        expect(await updated).toEqual({ locked: true });

        const newcomerSocket = await connect(newcomer.token);
        expect(await join(newcomerSocket, sessionId)).toMatchObject({ ok: false, code: 'ROOM_LOCKED' });

        // The student drops and reconnects: still allowed in.
        studentSocket.close();
        await wait(FLUSH_MS * 2);
        const rejoin = await connect(student.token);
        expect(await join(rejoin, sessionId)).toMatchObject({ ok: true });
    });

    it('refuses lock from a student', async () => {
        const { student, sessionId } = await liveClass();
        const socket = await connect(student.token);
        await join(socket, sessionId);

        expect(await emitWithAck(socket, 'session:lock', { sessionId, locked: true })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
        expect((await ClassSession.findById(sessionId))?.locked).toBe(false);
    });
});

describe('lifecycle broadcasts', () => {
    it('tells the lobby when the host starts the class', async () => {
        const host = await registerUser(api);
        const student = await registerUser(api);
        const cls = (await api('/api/classes', { method: 'POST', token: host.token, body: { title: 'Lobby test' } })).body.data.class;
        await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: student.token });
        const lobby = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: student.token });

        const socket = await connect(student.token);
        const state = await join(socket, lobby.body.data.session.id);
        expect(state.state.session.status).toBe('waiting');

        const update = waitFor(socket, 'session:updated');
        await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
        expect(await update).toMatchObject({ status: 'live', startedAt: expect.any(String) });
    });

    it('sends session:ended to everyone and empties the room', async () => {
        const { host, student, sessionId } = await liveClass();
        const hostSocket = await connect(host.token);
        const studentSocket = await connect(student.token);
        await join(hostSocket, sessionId);
        await join(studentSocket, sessionId);

        const endedForStudent = waitFor(studentSocket, 'session:ended');
        const endedForHost = waitFor(hostSocket, 'session:ended');
        await api(`/api/sessions/${sessionId}/end`, { method: 'POST', token: host.token });

        expect(await endedForStudent).toMatchObject({ id: sessionId, status: 'ended', endedReason: 'host_ended' });
        expect(await endedForHost).toMatchObject({ status: 'ended' });
        expect(server.realtime.presence.count(sessionId)).toBe(0);
    });

    it('records the peak number of participants', async () => {
        const { host, student, sessionId } = await liveClass();
        const a = await connect(host.token);
        const b = await connect(student.token);
        await join(a, sessionId);
        await join(b, sessionId);
        await wait(FLUSH_MS * 4);
        b.close();
        await wait(FLUSH_MS * 4);

        expect((await ClassSession.findById(sessionId))?.peakParticipants).toBe(2);
    });
});

describe('co-host changes reach the room', () => {
    it('updates the role in everyone\'s list and gives the new co-host staff access', async () => {
        const { host, student, cls, sessionId } = await liveClass();
        const hostSocket = await connect(host.token);
        const studentSocket = await connect(student.token);
        await join(hostSocket, sessionId);
        await join(studentSocket, sessionId);
        await wait(FLUSH_MS * 3);

        const roleNotice = waitFor(studentSocket, 'class:role');
        const delta = waitFor(hostSocket, 'participants:delta');
        await api(`/api/classes/${cls.id}/cohosts/${student.userId}`, { method: 'PUT', token: host.token });

        expect(await roleNotice).toEqual({ role: 'cohost' });
        expect(await delta).toMatchObject({ updated: [expect.objectContaining({ userId: student.userId, role: 'cohost' })] });

        // Now allowed to lock.
        expect(await emitWithAck(studentSocket, 'session:lock', { sessionId, locked: true })).toMatchObject({ ok: true });
    });
});
