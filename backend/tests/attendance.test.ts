/**
 * Phase 6: attendance. Covers docs/05-ATTENDANCE.md section 5.7.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import {
    apiClient,
    connectDatabase,
    createLiveClass,
    disconnectDatabase,
    joinRoom,
    resetDatabase,
    startTestServer,
    wait,
    type TestServer,
} from './helpers';
import { AttendanceRecord, AttendanceSegment } from '../src/models/Attendance';
import { ClassSession } from '../src/models/ClassSession';
import {
    attendanceRows,
    closeAttendance,
    closeStale,
    openAttendance,
    recoverAfterRestart,
} from '../src/services/attendance';

let server: TestServer;
let api: ReturnType<typeof apiClient>;
const sockets: Socket[] = [];

beforeAll(async () => {
    await connectDatabase();
    await Promise.all([AttendanceRecord.init(), AttendanceSegment.init(), ClassSession.init()]);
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

const t0 = new Date('2026-12-04T09:00:00Z');
const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);

describe('segments and totals (service level, exact times)', () => {
    it('adds up leave and rejoin instead of resetting', async () => {
        const { student, sessionId } = await createLiveClass(api);

        await openAttendance(sessionId, student.userId, 'student', at(2));
        await closeAttendance(sessionId, student.userId, at(20), 'leave');
        await openAttendance(sessionId, student.userId, 'student', at(25));
        await closeAttendance(sessionId, student.userId, at(60), 'leave');

        const record = await AttendanceRecord.findOne({ sessionId, userId: student.userId }).lean();
        expect(record?.totalSeconds).toBe(53 * 60); // 18 + 35 minutes
        expect(record?.joinCount).toBe(2);
        expect(record?.firstJoinedAt).toEqual(at(2));
        expect(record?.lastLeftAt).toEqual(at(60));
        expect(record).toMatchObject({ fullName: 'Stu Dent', matricNumber: student.matricNumber, department: 'CSC' });

        const segments = await AttendanceSegment.find({ sessionId }).sort({ startedAt: 1 }).lean();
        expect(segments.map((s) => [s.startedAt, s.endedAt, s.endReason])).toEqual([
            [at(2), at(20), 'leave'],
            [at(25), at(60), 'leave'],
        ]);
    });

    it('opens only one segment when two joins race', async () => {
        const { student, sessionId } = await createLiveClass(api);
        await Promise.all([1, 2, 3, 4].map(() => openAttendance(sessionId, student.userId, 'student', at(0))));

        expect(await AttendanceSegment.countDocuments({ sessionId, endedAt: null })).toBe(1);
        expect((await AttendanceRecord.findOne({ sessionId }).lean())?.joinCount).toBe(1);
    });

    it('never closes a segment before it opened', async () => {
        const { student, sessionId } = await createLiveClass(api);
        await openAttendance(sessionId, student.userId, 'student', at(10));
        await closeAttendance(sessionId, student.userId, at(5), 'timeout');

        expect((await AttendanceRecord.findOne({ sessionId }).lean())?.totalSeconds).toBe(0);
    });

    it('closes stale records at their last heartbeat, not when the sweeper runs', async () => {
        const { student, sessionId } = await createLiveClass(api);
        await openAttendance(sessionId, student.userId, 'student', at(0));
        await AttendanceRecord.updateOne({ sessionId }, { $set: { lastHeartbeatAt: at(12) } });

        const closed = await closeStale(() => false, at(30));

        expect(closed).toBe(1);
        const record = await AttendanceRecord.findOne({ sessionId }).lean();
        expect(record?.totalSeconds).toBe(12 * 60);
        expect(record?.openSince).toBeNull();
        expect((await AttendanceSegment.findOne({ sessionId }).lean())?.endReason).toBe('timeout');
    });

    it('leaves alone stale records of people the server can still see', async () => {
        const { student, sessionId } = await createLiveClass(api);
        await openAttendance(sessionId, student.userId, 'student', at(0));
        await AttendanceRecord.updateOne({ sessionId }, { $set: { lastHeartbeatAt: at(1) } });

        expect(await closeStale(() => true, at(30))).toBe(0);
    });

    it('recovers after a restart by closing every open segment at its last heartbeat', async () => {
        const { student, host, sessionId } = await createLiveClass(api);
        await openAttendance(sessionId, student.userId, 'student', at(0));
        await openAttendance(sessionId, host.userId, 'host', at(0));
        await AttendanceRecord.updateMany({ sessionId }, { $set: { lastHeartbeatAt: at(40) } });

        expect(await recoverAfterRestart()).toBe(2);
        const totals = (await AttendanceRecord.find({ sessionId }).lean()).map((r) => r.totalSeconds);
        expect(totals).toEqual([40 * 60, 40 * 60]);
    });

    it('counts lobby time, reports it separately, and measures % against taught time', async () => {
        const { student, sessionId } = await createLiveClass(api, { start: false });
        // Lobby from 08:50, host starts 09:00, ends 10:00; student stays until 09:30.
        await openAttendance(sessionId, student.userId, 'student', at(-10));
        await closeAttendance(sessionId, student.userId, at(30), 'leave');

        const rows = await attendanceRows(sessionId, { startedAt: at(0), endedAt: at(60) }, at(90));
        expect(rows[0]).toMatchObject({ totalSeconds: 40 * 60, lobbySeconds: 10 * 60, percent: 50, inClass: false });
    });

    it('caps % at 100 for someone there from lobby to end', async () => {
        const { student, sessionId } = await createLiveClass(api, { start: false });
        await openAttendance(sessionId, student.userId, 'student', at(-30));
        await closeAttendance(sessionId, student.userId, at(60), 'session_end');

        const [row] = await attendanceRows(sessionId, { startedAt: at(0), endedAt: at(60) }, at(60));
        expect(row.percent).toBe(100);
        expect(row.totalSeconds).toBe(90 * 60);
    });
});

describe('attendance driven by the live room', () => {
    it('opens on join, keeps one segment across two tabs, closes when the last tab leaves', async () => {
        const { student, sessionId } = await createLiveClass(api);
        const tab1 = await joinRoom(server.baseUrl, student.token, sessionId, sockets);
        const tab2 = await joinRoom(server.baseUrl, student.token, sessionId, sockets);
        await wait(100);

        expect(await AttendanceSegment.countDocuments({ sessionId, userId: student.userId })).toBe(1);
        expect((await AttendanceRecord.findOne({ sessionId, userId: student.userId }).lean())?.openSince).not.toBeNull();

        tab1.socket.close();
        await wait(150);
        expect((await AttendanceRecord.findOne({ sessionId, userId: student.userId }).lean())?.openSince).not.toBeNull();

        tab2.socket.close();
        await wait(250);
        const record = await AttendanceRecord.findOne({ sessionId, userId: student.userId }).lean();
        expect(record?.openSince).toBeNull();
        expect(record?.joinCount).toBe(1);
        expect((await AttendanceSegment.findOne({ sessionId, userId: student.userId }).lean())?.endReason).toBe('disconnect');
    });

    it('rejoining continues the total (two segments, joinCount 2)', async () => {
        const { student, sessionId } = await createLiveClass(api);
        const first = await joinRoom(server.baseUrl, student.token, sessionId, sockets);
        await wait(300);
        first.socket.close();
        await wait(200);
        const afterFirst = (await AttendanceRecord.findOne({ sessionId, userId: student.userId }).lean())!.totalSeconds;

        const second = await joinRoom(server.baseUrl, student.token, sessionId, sockets);
        await wait(300);
        second.socket.close();
        await wait(200);

        const record = await AttendanceRecord.findOne({ sessionId, userId: student.userId }).lean();
        expect(record?.joinCount).toBe(2);
        expect(record!.totalSeconds).toBeGreaterThan(afterFirst);
        expect(await AttendanceSegment.countDocuments({ sessionId, userId: student.userId })).toBe(2);
    });

    it('closes everyone at the end time when the host ends the class', async () => {
        const { host, student, sessionId } = await createLiveClass(api);
        await joinRoom(server.baseUrl, host.token, sessionId, sockets);
        await joinRoom(server.baseUrl, student.token, sessionId, sockets);
        await wait(100);

        await api(`/api/sessions/${sessionId}/end`, { method: 'POST', token: host.token });
        const session = await ClassSession.findById(sessionId).lean();

        const segments = await AttendanceSegment.find({ sessionId }).lean();
        expect(segments).toHaveLength(2);
        for (const s of segments) {
            expect(s.endReason).toBe('session_end');
            expect(s.endedAt).toEqual(session!.endedAt);
        }
    });
});

describe('attendance API', () => {
    it('shows staff everyone and students only themselves', async () => {
        const { host, student, sessionId } = await createLiveClass(api);
        await joinRoom(server.baseUrl, host.token, sessionId, sockets);
        await joinRoom(server.baseUrl, student.token, sessionId, sockets);
        await wait(100);

        const asHost = await api(`/api/sessions/${sessionId}/attendance`, { token: host.token });
        expect(asHost.status).toBe(200);
        expect(asHost.body.data.rows.map((r: any) => r.fullName).sort()).toEqual(['Dr Host', 'Stu Dent']);
        expect(asHost.body.data.summary).toEqual({ attended: 2, inClass: 2 });

        const asStudent = await api(`/api/sessions/${sessionId}/attendance`, { token: student.token });
        expect(asStudent.body.data.rows).toHaveLength(1);
        expect(asStudent.body.data.rows[0]).toMatchObject({ fullName: 'Stu Dent', inClass: true });
        expect(asStudent.body.data.summary).toBeUndefined();
    });

    it('exports CSV for staff only, with matric numbers and safe cells', async () => {
        const { host, student, sessionId } = await createLiveClass(api);
        await openAttendance(sessionId, student.userId, 'student', at(0));
        await closeAttendance(sessionId, student.userId, at(30), 'leave');
        // A name crafted to run as a spreadsheet formula must not.
        await AttendanceRecord.updateOne({ sessionId, userId: student.userId }, { $set: { fullName: '=HYPERLINK("x")' } });

        const response = await fetch(`${server.baseUrl}/api/sessions/${sessionId}/attendance.csv`, {
            headers: { Authorization: `Bearer ${host.token}` },
        });
        const csv = await response.text();
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/csv');
        expect(response.headers.get('content-disposition')).toMatch(/attendance-CSC-301-\d{4}-\d{2}-\d{2}\.csv/);
        expect(csv).toContain('Department,Full name,Matric number');
        expect(csv).toContain('Computer Science,'); // full name, not the code
        expect(csv).toContain(student.matricNumber);
        expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
        expect(csv).toContain(',30.0,');

        const segments = await fetch(`${server.baseUrl}/api/sessions/${sessionId}/attendance.csv?detail=segments`, {
            headers: { Authorization: `Bearer ${host.token}` },
        });
        expect(await segments.text()).toContain('leave');

        const asStudent = await api(`/api/sessions/${sessionId}/attendance.csv`, { token: student.token });
        expect(asStudent.status).toBe(403);
    });

    it('lists a class\'s sessions for members', async () => {
        const { host, cls } = await createLiveClass(api);
        const result = await api(`/api/classes/${cls.id}/sessions`, { token: host.token });
        expect(result.status).toBe(200);
        expect(result.body.data.sessions).toHaveLength(1);
        expect(result.body.data.sessions[0].status).toBe('live');
    });
});
