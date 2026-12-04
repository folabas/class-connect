import type { Response } from 'express';
import mongoose from 'mongoose';
import type { AuthRequest } from '../middleware/auth';
import { ClassSession, type IClassSession } from '../models/ClassSession';
import { getRealtime } from '../services/realtime';
import { endSession, serializeSession } from '../services/sessionService';
import { AppError } from '../utils/errors';
import { sendData } from '../utils/http';
import { loadClassById, requireRole, serializeClass } from './classController';
import { attendanceCsv, attendanceRows, attendanceWorkbook, segmentsCsv } from '../services/attendance';
import { Message, serializeMessage } from '../models/Message';

async function loadSession(id: string): Promise<IClassSession> {
    const session = mongoose.isValidObjectId(id) ? await ClassSession.findById(id) : null;
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found.');
    return session;
}

// GET /api/sessions/:id: any member; used by the room and the end-of-class summary.
export async function getSession(req: AuthRequest, res: Response): Promise<void> {
    const session = await loadSession(String(req.params.id));
    const cls = await loadClassById(session.classId.toString());
    const role = await requireRole(cls, req.user!.userId, ['host', 'cohost', 'student']);
    const rt = getRealtime(req.app);

    sendData(res, 200, {
        session: { ...serializeSession(session), participantCount: rt.presence.count(session._id.toString()) },
        class: serializeClass(cls, { role }),
    });
}

// POST /api/sessions/:id/end: host only.
export async function endClassSession(req: AuthRequest, res: Response): Promise<void> {
    const session = await loadSession(String(req.params.id));
    const cls = await loadClassById(session.classId.toString());
    await requireRole(cls, req.user!.userId, ['host']);
    const ended = await endSession(session._id.toString(), getRealtime(req.app));
    sendData(res, 200, { session: serializeSession(ended) });
}

/* ------------------------------------------------------------------------ */
/* Attendance (Phase 6)                                                     */
/* ------------------------------------------------------------------------ */

// GET /api/sessions/:id/attendance: staff see everyone; students see their own row.
export async function getAttendance(req: AuthRequest, res: Response): Promise<void> {
    const session = await loadSession(String(req.params.id));
    const cls = await loadClassById(session.classId.toString());
    const role = await requireRole(cls, req.user!.userId, ['host', 'cohost', 'student']);
    const now = new Date();
    const staff = role === 'host' || role === 'cohost';

    const rows = await attendanceRows(session._id.toString(), session, now, staff ? undefined : req.user!.userId);
    const end = session.endedAt ?? now;
    const classSeconds = session.startedAt ? Math.max(0, Math.round((end.getTime() - session.startedAt.getTime()) / 1000)) : 0;

    sendData(res, 200, {
        session: serializeSession(session),
        classSeconds,
        rows,
        ...(staff ? { summary: { attended: rows.length, inClass: rows.filter((r) => r.inClass).length } } : {}),
    });
}

// GET /api/sessions/:id/attendance.csv[?detail=segments]: staff only.
export async function exportAttendance(req: AuthRequest, res: Response): Promise<void> {
    const session = await loadSession(String(req.params.id));
    const cls = await loadClassById(session.classId.toString());
    await requireRole(cls, req.user!.userId, ['host', 'cohost']);

    const detail = req.query.detail === 'segments';
    const csv = detail
        ? await segmentsCsv(session._id.toString())
        : attendanceCsv(await attendanceRows(session._id.toString(), session, new Date()));

    const date = (session.startedAt ?? session.openedAt).toISOString().slice(0, 10);
    const slug = (cls.courseCode ?? cls.title).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'class';
    const filename = `attendance-${slug}-${date}${detail ? '-segments' : ''}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    // BOM so Excel opens UTF-8 names (e.g. accented characters) correctly.
    res.status(200).send(`﻿${csv}`);
}

/* ------------------------------------------------------------------------ */
/* Chat history (Phase 5)                                                   */
/* ------------------------------------------------------------------------ */

// GET /api/sessions/:id/messages?before=<ISO>&limit=<n>: any member, newest page first.
export async function getMessages(req: AuthRequest, res: Response): Promise<void> {
    const session = await loadSession(String(req.params.id));
    const cls = await loadClassById(session.classId.toString());
    await requireRole(cls, req.user!.userId, ['host', 'cohost', 'student']);

    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const before = typeof req.query.before === 'string' ? new Date(req.query.before) : null;
    const filter: Record<string, unknown> = { sessionId: session._id };
    if (before && !Number.isNaN(before.getTime())) filter.createdAt = { $lt: before };

    const page = await Message.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    sendData(res, 200, { messages: page.reverse().map(serializeMessage), hasMore: page.length === limit });
}

// GET /api/sessions/:id/attendance.xlsx: staff only. Excel with one table per department.
export async function exportAttendanceWorkbook(req: AuthRequest, res: Response): Promise<void> {
    const session = await loadSession(String(req.params.id));
    const cls = await loadClassById(session.classId.toString());
    await requireRole(cls, req.user!.userId, ['host', 'cohost']);

    const now = new Date();
    const end = session.endedAt ?? now;
    const classSeconds = session.startedAt ? Math.max(0, (end.getTime() - session.startedAt.getTime()) / 1000) : 0;
    const rows = await attendanceRows(session._id.toString(), session, now);
    const buffer = await attendanceWorkbook(rows, {
        classTitle: cls.title,
        courseCode: cls.courseCode ?? null,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        classSeconds,
    });

    const date = (session.startedAt ?? session.openedAt).toISOString().slice(0, 10);
    const slug = (cls.courseCode ?? cls.title).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'class';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${slug}-${date}.xlsx"`);
    res.status(200).send(buffer);
}
