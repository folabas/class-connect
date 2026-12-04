/**
 * Phase 2: classes, membership, co-hosts and the session lifecycle (REST).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    apiClient,
    connectDatabase,
    disconnectDatabase,
    registerUser,
    resetDatabase,
    startTestServer,
    type TestServer,
} from './helpers';
import { ClassModel } from '../src/models/Class';
import { ClassMember } from '../src/models/ClassMember';
import { ClassSession } from '../src/models/ClassSession';
import { cancelStaleLobbies, LOBBY_TIMEOUT_MS } from '../src/services/sessionService';

let server: TestServer;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
    await connectDatabase();
    await Promise.all([ClassModel.init(), ClassMember.init(), ClassSession.init()]);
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

async function createClass(token: string, body: Record<string, unknown> = { title: 'Data Structures', courseCode: 'csc 301' }) {
    const result = await api('/api/classes', { method: 'POST', token, body });
    if (result.status !== 201) throw new Error(`createClass failed: ${JSON.stringify(result.body)}`);
    return result.body.data.class;
}

/** Host + one student who has joined by code. */
async function classWithStudent() {
    const host = await registerUser(api, { fullName: 'Dr Host' });
    const student = await registerUser(api, { fullName: 'Stu Dent' });
    const cls = await createClass(host.token);
    await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: student.token });
    return { host, student, cls };
}

describe('classes', () => {
    it('lets any user create a class and makes them its host', async () => {
        const user = await registerUser(api);
        const cls = await createClass(user.token);

        expect(cls.joinCode).toMatch(/^[2-9BCDFGHJKMNPQRSTVWXYZ]{6}$/);
        expect(cls.courseCode).toBe('CSC 301');
        expect(cls.role).toBe('host');
        expect(await ClassMember.countDocuments({ classId: cls.id, userId: user.userId, role: 'host' })).toBe(1);
    });

    it('validates the title', async () => {
        const user = await registerUser(api);
        const result = await api('/api/classes', { method: 'POST', token: user.token, body: { title: 'x' } });

        expect(result.status).toBe(400);
        expect(result.body.fields.title).toBeTruthy();
    });

    it('shows a class by join code to a non-member, with role null', async () => {
        const host = await registerUser(api, { fullName: 'Dr Host' });
        const visitor = await registerUser(api);
        const cls = await createClass(host.token);

        const result = await api(`/api/classes/${cls.joinCode.toLowerCase()}`, { token: visitor.token });

        expect(result.status).toBe(200);
        expect(result.body.data.class).toMatchObject({ id: cls.id, role: null, hostName: 'Dr Host', openSession: null });
    });

    it('returns CLASS_NOT_FOUND for an unknown code', async () => {
        const user = await registerUser(api);
        const result = await api('/api/classes/ZZZZZZ', { token: user.token });

        expect(result.status).toBe(404);
        expect(result.body.code).toBe('CLASS_NOT_FOUND');
    });

    it('joins as a student, idempotently, and lists the class for both users', async () => {
        const { host, student, cls } = await classWithStudent();
        const again = await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: student.token });

        expect(again.body.data.class.role).toBe('student');
        expect(await ClassMember.countDocuments({ classId: cls.id })).toBe(2);

        const studentList = await api('/api/classes', { token: student.token });
        const hostList = await api('/api/classes', { token: host.token });
        expect(studentList.body.data.classes.map((c: any) => [c.id, c.role])).toEqual([[cls.id, 'student']]);
        expect(hostList.body.data.classes.map((c: any) => [c.id, c.role])).toEqual([[cls.id, 'host']]);
    });

    it('requires authentication', async () => {
        const result = await api('/api/classes');
        expect(result.status).toBe(401);
    });
});

describe('co-hosts', () => {
    it('lets the host appoint and remove a co-host', async () => {
        const { host, student, cls } = await classWithStudent();

        const add = await api(`/api/classes/${cls.id}/cohosts/${student.userId}`, { method: 'PUT', token: host.token });
        expect(add.status).toBe(200);
        expect((await ClassMember.findOne({ classId: cls.id, userId: student.userId }))?.role).toBe('cohost');

        const remove = await api(`/api/classes/${cls.id}/cohosts/${student.userId}`, { method: 'DELETE', token: host.token });
        expect(remove.status).toBe(200);
        expect((await ClassMember.findOne({ classId: cls.id, userId: student.userId }))?.role).toBe('student');
    });

    it('does not let a student or co-host appoint co-hosts', async () => {
        const { host, student, cls } = await classWithStudent();
        const other = await registerUser(api);
        await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: other.token });

        const byStudent = await api(`/api/classes/${cls.id}/cohosts/${other.userId}`, { method: 'PUT', token: student.token });
        expect(byStudent.status).toBe(403);
        expect(byStudent.body.code).toBe('FORBIDDEN');

        await api(`/api/classes/${cls.id}/cohosts/${student.userId}`, { method: 'PUT', token: host.token });
        const byCohost = await api(`/api/classes/${cls.id}/cohosts/${other.userId}`, { method: 'PUT', token: student.token });
        expect(byCohost.status).toBe(403);
    });

    it('only appoints existing members, and never demotes the host', async () => {
        const { host, cls } = await classWithStudent();
        const outsider = await registerUser(api);

        const notMember = await api(`/api/classes/${cls.id}/cohosts/${outsider.userId}`, { method: 'PUT', token: host.token });
        expect(notMember.status).toBe(404);
        expect(notMember.body.code).toBe('NOT_A_MEMBER');

        const self = await api(`/api/classes/${cls.id}/cohosts/${host.userId}`, { method: 'PUT', token: host.token });
        expect(self.status).toBe(400);
        expect((await ClassMember.findOne({ classId: cls.id, userId: host.userId }))?.role).toBe('host');
    });

    it('lists members (with matric numbers) to staff only', async () => {
        const { host, student, cls } = await classWithStudent();

        const asHost = await api(`/api/classes/${cls.id}/members`, { token: host.token });
        expect(asHost.status).toBe(200);
        expect(asHost.body.data.members).toHaveLength(2);
        expect(asHost.body.data.members.find((m: any) => m.userId === student.userId)).toMatchObject({
            role: 'student',
            fullName: 'Stu Dent',
            matricNumber: student.matricNumber,
        });

        const asStudent = await api(`/api/classes/${cls.id}/members`, { token: student.token });
        expect(asStudent.status).toBe(403);
    });
});

describe('session lifecycle', () => {
    it('lets a member open a waiting lobby, and reuses it', async () => {
        const { student, host, cls } = await classWithStudent();

        const first = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: student.token });
        const second = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: host.token });

        expect(first.status).toBe(200);
        expect(first.body.data.session.status).toBe('waiting');
        expect(first.body.data.session.permissions).toMatchObject({ studentAudio: false, studentVideo: false, studentChat: true });
        expect(second.body.data.session.id).toBe(first.body.data.session.id);
    });

    it('keeps one open session when many members open the lobby at once', async () => {
        const { host, cls } = await classWithStudent();
        const students = await Promise.all([1, 2, 3, 4, 5].map(() => registerUser(api)));
        await Promise.all(students.map((s) => api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: s.token })));

        const results = await Promise.all(
            [host, ...students].map((u) => api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: u.token })),
        );

        expect(results.every((r) => r.status === 200)).toBe(true);
        expect(new Set(results.map((r) => r.body.data.session.id)).size).toBe(1);
        expect(await ClassSession.countDocuments({ classId: cls.id, open: true })).toBe(1);
    });

    it('refuses the lobby to non-members', async () => {
        const { cls } = await classWithStudent();
        const outsider = await registerUser(api);
        const result = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: outsider.token });

        expect(result.status).toBe(403);
        expect(result.body.code).toBe('NOT_A_MEMBER');
    });

    it('starts the waiting lobby (same session) when the host starts', async () => {
        const { host, student, cls } = await classWithStudent();
        const lobby = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: student.token });

        const start = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });

        expect(start.status).toBe(200);
        expect(start.body.data.session).toMatchObject({ id: lobby.body.data.session.id, status: 'live' });
        expect(start.body.data.session.startedAt).toBeTruthy();
    });

    it('starts a live session directly when there is no lobby, and refuses a second start', async () => {
        const { host, cls } = await classWithStudent();

        const start = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
        expect(start.body.data.session.status).toBe('live');

        const again = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
        expect(again.status).toBe(409);
        expect(again.body.code).toBe('SESSION_ALREADY_LIVE');
    });

    it('does not let a student or co-host start or end the class', async () => {
        const { host, student, cls } = await classWithStudent();
        await api(`/api/classes/${cls.id}/cohosts/${student.userId}`, { method: 'PUT', token: host.token });

        const start = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: student.token });
        expect(start.status).toBe(403);

        const live = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
        const end = await api(`/api/sessions/${live.body.data.session.id}/end`, { method: 'POST', token: student.token });
        expect(end.status).toBe(403);
    });

    it('ends a session, after which the lobby opens a fresh one', async () => {
        const { host, student, cls } = await classWithStudent();
        const live = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
        const sessionId = live.body.data.session.id;

        const end = await api(`/api/sessions/${sessionId}/end`, { method: 'POST', token: host.token });
        expect(end.body.data.session).toMatchObject({ status: 'ended', endedReason: 'host_ended' });

        const endAgain = await api(`/api/sessions/${sessionId}/end`, { method: 'POST', token: host.token });
        expect(endAgain.status).toBe(409);

        const lobby = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: student.token });
        expect(lobby.body.data.session.id).not.toBe(sessionId);
        expect(lobby.body.data.session.status).toBe('waiting');
    });

    it('shows the session (with summary fields) to members only', async () => {
        const { host, student, cls } = await classWithStudent();
        const live = await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
        const sessionId = live.body.data.session.id;

        const asStudent = await api(`/api/sessions/${sessionId}`, { token: student.token });
        expect(asStudent.status).toBe(200);
        expect(asStudent.body.data.session).toMatchObject({ id: sessionId, status: 'live', participantCount: 0 });
        expect(asStudent.body.data.class.role).toBe('student');

        const outsider = await registerUser(api);
        const asOutsider = await api(`/api/sessions/${sessionId}`, { token: outsider.token });
        expect(asOutsider.status).toBe(403);
    });

    it('cancels lobbies the host never started after the timeout, but not live sessions', async () => {
        const { host, student, cls } = await classWithStudent();
        const other = await registerUser(api);
        const otherClass = await createClass(other.token, { title: 'Live one' });

        const lobby = await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: student.token });
        await api(`/api/classes/${otherClass.id}/sessions`, { method: 'POST', token: other.token });

        const later = new Date(Date.now() + LOBBY_TIMEOUT_MS + 60_000);
        const cancelled = await cancelStaleLobbies(server.realtime, later);

        expect(cancelled).toBe(1);
        const stored = await ClassSession.findById(lobby.body.data.session.id);
        expect(stored).toMatchObject({ status: 'cancelled', open: false, endedReason: 'not_started_timeout' });
        expect(await ClassSession.countDocuments({ classId: otherClass.id, status: 'live' })).toBe(1);
        void host;
    });
});
