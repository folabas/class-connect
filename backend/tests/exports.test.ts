/**
 * Attendance exports: full department names (never codes), sorted department
 * by department, and the Excel workbook with one table per department.
 */

import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    addStudent,
    apiClient,
    connectDatabase,
    createLiveClass,
    disconnectDatabase,
    resetDatabase,
    startTestServer,
    type TestServer,
} from './helpers';
import { closeAttendance, openAttendance } from '../src/services/attendance';
import { User } from '../src/models/User';

let server: TestServer;
let api: ReturnType<typeof apiClient>;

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

const t0 = new Date('2026-12-04T09:00:00Z');
const at = (m: number) => new Date(t0.getTime() + m * 60_000);

/** A class with students spread over all four departments, deliberately out of order. */
async function mixedClass() {
    const live = await createLiveClass(api); // student "Stu Dent" is CSC
    const people = [
        { name: 'Zara Okafor', dept: 'SEN' },
        { name: 'Ade Bello', dept: 'SEN' },
        { name: 'Chidi Eze', dept: 'CEE' },
        { name: 'Bisi Lawal', dept: 'CIS' },
        { name: 'Amaka Obi', dept: 'CSC' },
    ];
    const users = [live.student];
    for (const p of people) {
        const u = await addStudent(api, live, p.name);
        await User.updateOne({ _id: u.userId }, { $set: { department: p.dept } });
        users.push(u as typeof live.student);
    }
    for (const u of users) {
        await openAttendance(live.sessionId, u.userId, 'student', at(0));
        await closeAttendance(live.sessionId, u.userId, at(30), 'leave');
    }
    return live;
}

async function download(path: string, token: string) {
    const res = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    return res;
}

const EXPECTED_ORDER = [
    // Departments alphabetical by full name, students alphabetical within each.
    ['Computer and Electronics Engineering', 'Chidi Eze'],
    ['Computer and Information Science', 'Bisi Lawal'],
    ['Computer Science', 'Amaka Obi'],
    ['Computer Science', 'Stu Dent'],
    ['Software Engineering', 'Ade Bello'],
    ['Software Engineering', 'Zara Okafor'],
];

describe('CSV export', () => {
    it('uses full department names and sorts department by department', async () => {
        const live = await mixedClass();
        const csv = await (await download(`/api/sessions/${live.sessionId}/attendance.csv`, live.host.token)).text();
        const lines = csv.replace(/^﻿/, '').trim().split(/\r?\n/);

        expect(lines[0].startsWith('Department,Full name,Matric number')).toBe(true);
        const body = lines.slice(1).map((l) => l.split(',').slice(0, 2));
        expect(body).toEqual(EXPECTED_ORDER);
        expect(csv).not.toMatch(/(^|,)(CSC|SEN|CIS|CEE)(,|$)/m); // no bare codes
    });

    it('sorts the join/leave detail export the same way, with the department first', async () => {
        const live = await mixedClass();
        const csv = await (await download(`/api/sessions/${live.sessionId}/attendance.csv?detail=segments`, live.host.token)).text();
        const lines = csv.replace(/^﻿/, '').trim().split(/\r?\n/);
        expect(lines[0].startsWith('Department,Full name,Matric number,Joined')).toBe(true);
        expect(lines.slice(1).map((l) => l.split(',').slice(0, 2))).toEqual(EXPECTED_ORDER);
    });

    it('returns full department names from the attendance API too', async () => {
        const live = await mixedClass();
        const res = await api(`/api/sessions/${live.sessionId}/attendance`, { token: live.host.token });
        expect(res.body.data.rows.map((r: any) => [r.departmentName, r.fullName])).toEqual(EXPECTED_ORDER);
        expect(res.body.data.rows[0].department).toBe('CEE'); // code still available for programs
    });
});

describe('Excel export', () => {
    it('has a summary, an all-students table, and one table per department', async () => {
        const live = await mixedClass();
        const res = await download(`/api/sessions/${live.sessionId}/attendance.xlsx`, live.host.token);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('spreadsheetml');
        expect(res.headers.get('content-disposition')).toMatch(/attendance-CSC-301-\d{4}-\d{2}-\d{2}\.xlsx/);

        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
        expect(wb.worksheets.map((w) => w.name)).toEqual([
            'Summary',
            'All students',
            'Computer & Electronics Eng.', // shortened readably: Excel caps sheet names at 31 characters
            'Computer & Information Science',
            'Computer Science',
            'Software Engineering',
        ]);

        const all = wb.getWorksheet('All students')!;
        const allRows = all.getSheetValues().slice(2).map((r: any) => [r[1], r[2]]);
        expect(allRows).toEqual(EXPECTED_ORDER);
        expect(Object.keys((all as any).tables ?? {}).length).toBe(1); // a real Excel table

        const sen = wb.getWorksheet('Software Engineering')!;
        expect(sen.getRow(1).values).toContain('Full name');
        expect(sen.getSheetValues().slice(2).map((r: any) => r[1])).toEqual(['Ade Bello', 'Zara Okafor']);
        expect(sen.getRow(2).getCell(6).value).toBe(30); // total minutes

        const summary = wb.getWorksheet('Summary')!;
        const deptRows = summary.getSheetValues().filter((r: any) => r && typeof r[2] === 'number' && r[1] !== 'Taught minutes');
        expect(deptRows.map((r: any) => [r[1], r[2]])).toEqual([
            ['Computer and Electronics Engineering', 1],
            ['Computer and Information Science', 1],
            ['Computer Science', 2],
            ['Software Engineering', 2],
        ]);
    });

    it('is for staff only', async () => {
        const live = await mixedClass();
        const res = await download(`/api/sessions/${live.sessionId}/attendance.xlsx`, live.student.token);
        expect(res.status).toBe(403);
    });

    it('writes formula-looking names as plain text', async () => {
        const live = await createLiveClass(api);
        await User.updateOne({ _id: live.student.userId }, { $set: { fullName: '=HYPERLINK("http://x")' } });
        await openAttendance(live.sessionId, live.student.userId, 'student', at(0));
        const res = await download(`/api/sessions/${live.sessionId}/attendance.xlsx`, live.host.token);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
        const cell = wb.getWorksheet('All students')!.getRow(2).getCell(2);
        expect(cell.value).toBe('=HYPERLINK("http://x")');
        expect(cell.formula).toBeUndefined();
    });
});
