/**
 * Attendance: cumulative time in class across leave/rejoin.
 * Design and edge cases: docs/05-ATTENDANCE.md.
 *
 * Driven by presence: a segment opens when a user's FIRST socket enters a
 * session and closes when their LAST socket leaves, so extra tabs never
 * double-count. All timestamps are server time.
 *
 * Liveness comes from Socket.IO's own ping/pong rather than an app-level
 * heartbeat timer, because browsers throttle timers in background tabs to
 * about once a minute; a student who switches to their notes would otherwise
 * be timed out of class. Ping replies are handled by the network layer and keep
 * flowing in background tabs.
 */

import mongoose from 'mongoose';
import { AttendanceRecord, AttendanceSegment, type SegmentEndReason } from '../models/Attendance';
import type { ClassRole } from '../models/ClassMember';
import { User } from '../models/User';
import { isDuplicateKey } from '../utils/errors';
import { departmentName } from '../config/institution';

/** An open record with no heartbeat for this long, and nobody present, is closed. */
export const STALE_AFTER_MS = 2 * 60 * 1000;

export async function openAttendance(sessionId: string, userId: string, role: ClassRole, at = new Date()) {
    const user = await User.findById(userId).select('fullName matricNumber department').lean();
    if (!user) return;

    try {
        // Matches only when NOT already open; if it is open, the upsert collides
        // with the unique (sessionId, userId) index and we leave it alone.
        await AttendanceRecord.findOneAndUpdate(
            { sessionId, userId, openSince: null },
            {
                $set: { openSince: at, lastHeartbeatAt: at, role },
                $inc: { joinCount: 1 },
                $setOnInsert: {
                    firstJoinedAt: at,
                    totalSeconds: 0,
                    fullName: user.fullName,
                    matricNumber: user.matricNumber,
                    department: user.department,
                },
            },
            { upsert: true },
        );
        await AttendanceSegment.create({ sessionId, userId, startedAt: at });
    } catch (error) {
        if (!isDuplicateKey(error)) throw error; // already open: nothing to do
    }
}

export async function closeAttendance(sessionId: string, userId: string, at: Date, reason: SegmentEndReason) {
    const previous = await AttendanceRecord.findOneAndUpdate(
        { sessionId, userId, openSince: { $ne: null } },
        { $set: { openSince: null } },
        { new: false },
    );
    if (!previous?.openSince) return;

    // Never close before it opened (clock edge cases, an old heartbeat).
    const end = new Date(Math.max(at.getTime(), previous.openSince.getTime()));
    const seconds = (end.getTime() - previous.openSince.getTime()) / 1000;

    await Promise.all([
        AttendanceRecord.updateOne({ _id: previous._id }, { $inc: { totalSeconds: seconds }, $set: { lastLeftAt: end } }),
        AttendanceSegment.updateOne({ sessionId, userId, endedAt: null }, { $set: { endedAt: end, endReason: reason } }),
    ]);
}

/** Session ended: close every open segment at the end time. */
export async function closeAllForSession(sessionId: string, at: Date, reason: SegmentEndReason = 'session_end') {
    const open = await AttendanceRecord.find({ sessionId, openSince: { $ne: null } }).select('userId').lean();
    await Promise.all(open.map((r) => closeAttendance(sessionId, r.userId.toString(), at, reason)));
}

/** Mark everyone present as alive. One write per session, run on a timer. */
export async function recordHeartbeats(sessionId: string, userIds: string[], at = new Date()) {
    if (!userIds.length) return;
    await AttendanceRecord.updateMany(
        { sessionId, userId: { $in: userIds }, openSince: { $ne: null } },
        { $set: { lastHeartbeatAt: at } },
    );
}

/**
 * Close open records nobody is backing any more, at their last heartbeat
 * (not "now": a crashed tab must not be credited with time after it died).
 * `isPresent` excludes users the server can still see.
 */
export async function closeStale(isPresent: (sessionId: string, userId: string) => boolean, now = new Date(), staleAfterMs = STALE_AFTER_MS) {
    const stale = await AttendanceRecord.find({
        openSince: { $ne: null },
        lastHeartbeatAt: { $lt: new Date(now.getTime() - staleAfterMs) },
    })
        .select('sessionId userId lastHeartbeatAt')
        .lean();

    let closed = 0;
    for (const r of stale) {
        if (isPresent(r.sessionId.toString(), r.userId.toString())) continue;
        await closeAttendance(r.sessionId.toString(), r.userId.toString(), r.lastHeartbeatAt, 'timeout');
        closed += 1;
    }
    return closed;
}

/**
 * After a restart nobody is present in memory, so every open record is
 * orphaned. Close each at its last heartbeat; reconnecting clients open fresh
 * segments.
 */
export async function recoverAfterRestart() {
    const open = await AttendanceRecord.find({ openSince: { $ne: null } }).select('sessionId userId lastHeartbeatAt').lean();
    for (const r of open) {
        await closeAttendance(r.sessionId.toString(), r.userId.toString(), r.lastHeartbeatAt, 'timeout');
    }
    return open.length;
}

/* ------------------------------------------------------------------------ */
/* Reporting                                                                */
/* ------------------------------------------------------------------------ */

export interface AttendanceRow {
    userId: string;
    fullName: string;
    matricNumber: string;
    /** Stored code, e.g. CSC. */
    department: string;
    /** Full name, e.g. Computer Science: what people see and exports use. */
    departmentName: string;
    role: ClassRole;
    firstJoinedAt: Date;
    lastLeftAt: Date | null;
    inClass: boolean;
    totalSeconds: number;
    lobbySeconds: number;
    percent: number;
    joinCount: number;
}

interface SessionTimes {
    startedAt: Date | null;
    endedAt: Date | null;
}

/** Seconds of [start, end) that fall before `cutoff`. */
function secondsBefore(start: Date, end: Date, cutoff: Date | null) {
    const limit = cutoff ? Math.min(end.getTime(), cutoff.getTime()) : end.getTime();
    return Math.max(0, (limit - start.getTime()) / 1000);
}

/**
 * Live totals. % uses taught time (host start -> end) as the denominator,
 * capped at 100%, so one very early arrival cannot lower everyone else's
 * percentage (ADR-007). Lobby time is in the total and reported separately.
 */
export async function attendanceRows(sessionId: string, session: SessionTimes, now = new Date(), userId?: string): Promise<AttendanceRow[]> {
    const filter: Record<string, unknown> = { sessionId };
    if (userId) filter.userId = new mongoose.Types.ObjectId(userId);

    const [records, segments] = await Promise.all([
        AttendanceRecord.find(filter).sort({ fullName: 1 }).lean(),
        session.startedAt
            ? AttendanceSegment.find({ ...filter, startedAt: { $lt: session.startedAt } }).lean()
            : AttendanceSegment.find(filter).lean(),
    ]);

    const end = session.endedAt ?? now;
    const classSeconds = session.startedAt ? Math.max(0, (end.getTime() - session.startedAt.getTime()) / 1000) : 0;

    const lobbyByUser = new Map<string, number>();
    for (const seg of segments) {
        const segEnd = seg.endedAt ?? now;
        const lobby = secondsBefore(seg.startedAt, segEnd, session.startedAt);
        lobbyByUser.set(seg.userId.toString(), (lobbyByUser.get(seg.userId.toString()) ?? 0) + lobby);
    }

    const rows = records.map((r) => {
        const live = r.openSince ? Math.max(0, (now.getTime() - r.openSince.getTime()) / 1000) : 0;
        const total = r.totalSeconds + live;
        const lobby = lobbyByUser.get(r.userId.toString()) ?? 0;
        const taught = Math.max(0, total - lobby);
        return {
            userId: r.userId.toString(),
            fullName: r.fullName,
            matricNumber: r.matricNumber,
            department: r.department,
            departmentName: departmentName(r.department),
            role: r.role,
            firstJoinedAt: r.firstJoinedAt,
            lastLeftAt: r.lastLeftAt,
            inClass: Boolean(r.openSince),
            totalSeconds: Math.round(total),
            lobbySeconds: Math.round(lobby),
            percent: classSeconds > 0 ? Math.min(100, Math.round((taught / classSeconds) * 1000) / 10) : 0,
            joinCount: r.joinCount,
        };
    });
    return sortByDepartment(rows);
}

/** Department by department (by full name), then by student name within each. */
export function sortByDepartment<T extends { departmentName: string; fullName: string }>(rows: T[]): T[] {
    return [...rows].sort(
        (a, b) =>
            a.departmentName.localeCompare(b.departmentName, 'en', { sensitivity: 'base' }) ||
            a.fullName.localeCompare(b.fullName, 'en', { sensitivity: 'base' }),
    );
}

function csvCell(value: unknown): string {
    const text = value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value);
    // Quote everything that needs it; neutralise spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(header: string[], rows: unknown[][]): string {
    return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** One table, sorted department by department, with full department names. */
export function attendanceCsv(rows: AttendanceRow[]): string {
    return toCsv(
        ['Department', 'Full name', 'Matric number', 'Role', 'First joined', 'Last left', 'Total minutes', 'Lobby minutes', '% of session', 'Times joined'],
        sortByDepartment(rows).map((r) => [
            r.departmentName,
            r.fullName,
            r.matricNumber,
            r.role,
            r.firstJoinedAt,
            r.inClass ? 'still in class' : r.lastLeftAt,
            (r.totalSeconds / 60).toFixed(1),
            (r.lobbySeconds / 60).toFixed(1),
            r.percent.toFixed(1),
            r.joinCount,
        ]),
    );
}

export async function segmentsCsv(sessionId: string): Promise<string> {
    const [segments, records] = await Promise.all([
        AttendanceSegment.find({ sessionId }).sort({ startedAt: 1 }).lean(),
        AttendanceRecord.find({ sessionId }).select('userId fullName matricNumber department').lean(),
    ]);
    const who = new Map(records.map((r) => [r.userId.toString(), r]));
    const rows = segments.map((s) => {
        const r = who.get(s.userId.toString());
        return {
            departmentName: departmentName(r?.department ?? ''),
            fullName: r?.fullName ?? '',
            matricNumber: r?.matricNumber ?? '',
            segment: s,
        };
    });
    // Department, then student, then each student's joins in time order.
    const byText = (x: string, y: string) => x.localeCompare(y, 'en', { sensitivity: 'base' });
    const sorted = [...rows].sort(
        (a, b) =>
            byText(a.departmentName, b.departmentName) ||
            byText(a.fullName, b.fullName) ||
            a.segment.startedAt.getTime() - b.segment.startedAt.getTime(),
    );
    return toCsv(
        ['Department', 'Full name', 'Matric number', 'Joined', 'Left', 'Minutes', 'How it ended'],
        sorted.map(({ departmentName: dept, fullName, matricNumber, segment: s }) => {
            const minutes = s.endedAt ? ((s.endedAt.getTime() - s.startedAt.getTime()) / 60000).toFixed(1) : '';
            return [dept, fullName, matricNumber, s.startedAt, s.endedAt ?? 'still in class', minutes, s.endReason ?? ''];
        }),
    );
}

/* ------------------------------------------------------------------------ */
/* Excel export: one table per department                                   */
/* ------------------------------------------------------------------------ */

export interface WorkbookMeta {
    classTitle: string;
    courseCode: string | null;
    startedAt: Date | null;
    endedAt: Date | null;
    classSeconds: number;
}

const COLUMNS = [
    { name: 'Full name', key: 'fullName', width: 28 },
    { name: 'Matric number', key: 'matricNumber', width: 20 },
    { name: 'Role', key: 'role', width: 10 },
    { name: 'First joined', key: 'firstJoinedAt', width: 20, numFmt: 'yyyy-mm-dd hh:mm' },
    { name: 'Last left', key: 'lastLeft', width: 20, numFmt: 'yyyy-mm-dd hh:mm' },
    { name: 'Total minutes', key: 'totalMinutes', width: 14, numFmt: '0.0' },
    { name: 'Lobby minutes', key: 'lobbyMinutes', width: 14, numFmt: '0.0' },
    { name: '% of session', key: 'percent', width: 13, numFmt: '0.0' },
    { name: 'Times joined', key: 'joinCount', width: 13 },
] as const;

function rowValues(r: AttendanceRow) {
    return [
        r.fullName,
        r.matricNumber,
        r.role,
        r.firstJoinedAt,
        r.inClass ? 'still in class' : r.lastLeftAt,
        Math.round((r.totalSeconds / 60) * 10) / 10,
        Math.round((r.lobbySeconds / 60) * 10) / 10,
        r.percent,
        r.joinCount,
    ];
}

/** Excel sheet names: max 31 chars, no : \ / ? * [ ], unique. Shortened readably. */
function sheetName(name: string, used: Set<string>): string {
    // Shorten readably before cutting: "and" -> "&", then "Engineering" -> "Eng."
    let readable = name.replace(/[:\\/?*[\]]/g, ' ').trim();
    if (readable.length > 31) readable = readable.replace(/\band\b/gi, '&');
    if (readable.length > 31) readable = readable.replace(/\bEngineering\b/gi, 'Eng.');
    const base = readable.slice(0, 31) || 'Sheet';
    let candidate = base;
    for (let i = 2; used.has(candidate.toLowerCase()); i += 1) candidate = `${base.slice(0, 28)} ${i}`;
    used.add(candidate.toLowerCase());
    return candidate;
}

/** Excel table names: letters, digits, underscores; start with a letter. */
function tableName(name: string, index: number): string {
    return `T${index}_${name.replace(/[^A-Za-z0-9]+/g, '_')}`.slice(0, 250);
}

/**
 * Workbook with a Summary sheet, an "All students" sheet sorted department by
 * department, and one sheet per department, each a real Excel table (filter
 * buttons, banded rows). Strings are written as text, never formulas, so a
 * name like "=HYPERLINK(...)" cannot execute.
 */
export async function attendanceWorkbook(rows: AttendanceRow[], meta: WorkbookMeta): Promise<Buffer> {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ClassConnect';
    wb.created = new Date();

    const sorted = sortByDepartment(rows);
    const byDept = new Map<string, AttendanceRow[]>();
    for (const r of sorted) {
        const list = byDept.get(r.departmentName) ?? [];
        list.push(r);
        byDept.set(r.departmentName, list);
    }
    const used = new Set<string>();

    // Summary
    const summary = wb.addWorksheet(sheetName('Summary', used));
    summary.columns = [{ width: 34 }, { width: 18 }, { width: 18 }];
    const title = meta.courseCode ? `${meta.courseCode} · ${meta.classTitle}` : meta.classTitle;
    summary.addRow([`Attendance: ${title}`]).font = { bold: true, size: 14 };
    summary.addRow(['Started', meta.startedAt ?? 'not started']);
    summary.addRow(['Ended', meta.endedAt ?? 'still live']);
    summary.addRow(['Taught minutes', Math.round((meta.classSeconds / 60) * 10) / 10]);
    for (const cellRow of [2, 3]) summary.getCell(`B${cellRow}`).numFmt = 'yyyy-mm-dd hh:mm';
    summary.addRow([]);
    const head = summary.addRow(['Department', 'Attended', 'Average %']);
    head.font = { bold: true };
    for (const [dept, list] of byDept) {
        const students = list.filter((r) => r.role === 'student');
        const avg = students.length ? students.reduce((s, r) => s + r.percent, 0) / students.length : 0;
        summary.addRow([dept, students.length, Math.round(avg * 10) / 10]);
    }
    summary.addRow([]);
    summary.addRow(['Total minutes include lobby time; % is measured against taught time (host start to end).']).font = {
        italic: true,
        color: { argb: 'FF666666' },
    };

    // One table per sheet: "All students" first, then each department.
    const addTableSheet = (name: string, list: AttendanceRow[], withDept: boolean, index: number) => {
        const ws = wb.addWorksheet(sheetName(name, used), { views: [{ state: 'frozen', ySplit: 1 }] });
        const cols = withDept ? [{ name: 'Department', key: 'dept', width: 34 }, ...COLUMNS] : [...COLUMNS];
        ws.addTable({
            name: tableName(name, index),
            ref: 'A1',
            headerRow: true,
            style: { theme: 'TableStyleMedium2', showRowStripes: true },
            columns: cols.map((c) => ({ name: c.name, filterButton: true })),
            rows: list.length
                ? list.map((r) => (withDept ? [r.departmentName, ...rowValues(r)] : rowValues(r)))
                : [cols.map(() => '')],
        });
        cols.forEach((c, i) => {
            const column = ws.getColumn(i + 1);
            column.width = c.width;
            if ('numFmt' in c && c.numFmt) column.numFmt = c.numFmt;
        });
    };

    addTableSheet('All students', sorted, true, 0);
    let index = 1;
    for (const [dept, list] of byDept) addTableSheet(dept, list, false, index++);

    return Buffer.from(await wb.xlsx.writeBuffer());
}
