import type { Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { AuthRequest } from '../middleware/auth';
import { ClassModel, type IClass } from '../models/Class';
import { ClassMember, isStaff, roleIn, type ClassRole } from '../models/ClassMember';
import { ClassSession } from '../models/ClassSession';
import { User } from '../models/User';
import { generateJoinCode, normalizeJoinCode } from '../services/joinCode';
import { getRealtime } from '../services/realtime';
import { staffRoom, userChannel } from '../services/rooms';
import { findOpenSession, openLobby, serializeSession, startSession } from '../services/sessionService';
import { AppError, isDuplicateKey } from '../utils/errors';
import { sendData, sendError, zodFieldErrors } from '../utils/http';

/* ------------------------------------------------------------------------ */
/* Helpers                                                                  */
/* ------------------------------------------------------------------------ */

const createSchema = z.object({
    title: z.string().trim().min(2, 'Give the class a title').max(120, 'Title is too long'),
    courseCode: z
        .string()
        .trim()
        .max(20, 'Course code is too long')
        .optional()
        .transform((v) => (v ? v : undefined)),
});

async function loadClassById(id: string): Promise<IClass> {
    const cls = mongoose.isValidObjectId(id) ? await ClassModel.findById(id) : null;
    if (!cls) throw new AppError(404, 'CLASS_NOT_FOUND', 'Class not found.');
    return cls;
}

async function loadClassByCode(code: string): Promise<IClass> {
    const cls = await ClassModel.findOne({ joinCode: normalizeJoinCode(code) });
    if (!cls) throw new AppError(404, 'CLASS_NOT_FOUND', 'No class with that code.');
    return cls;
}

async function requireRole(cls: IClass, userId: string, allowed: ClassRole[]): Promise<ClassRole> {
    const role = await roleIn(cls._id, userId);
    if (!role) throw new AppError(403, 'NOT_A_MEMBER', 'Join this class first.');
    if (!allowed.includes(role)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do that.');
    return role;
}

function serializeClass(cls: IClass, extra: Record<string, unknown> = {}) {
    return {
        id: cls._id.toString(),
        title: cls.title,
        courseCode: cls.courseCode ?? null,
        joinCode: cls.joinCode,
        hostId: cls.hostId.toString(),
        maxParticipants: cls.maxParticipants,
        createdAt: cls.createdAt,
        ...extra,
    };
}

/* ------------------------------------------------------------------------ */
/* Handlers                                                                 */
/* ------------------------------------------------------------------------ */

// POST /api/classes: any user; the creator becomes host (ADR-006).
export async function createClass(req: AuthRequest, res: Response): Promise<void> {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', zodFieldErrors(parsed.error));
        return;
    }
    const userId = req.user!.userId;

    let cls: IClass | null = null;
    for (let attempt = 0; attempt < 5 && !cls; attempt += 1) {
        try {
            cls = await ClassModel.create({ ...parsed.data, hostId: userId, joinCode: generateJoinCode() });
        } catch (error) {
            if (!isDuplicateKey(error)) throw error; // join code collision: try another
        }
    }
    if (!cls) throw new Error('Could not allocate a unique join code');

    await ClassMember.create({ classId: cls._id, userId, role: 'host' });
    sendData(res, 201, { class: serializeClass(cls, { role: 'host', openSession: null }) });
}

// GET /api/classes: classes I host or belong to, with any open session.
export async function listMyClasses(req: AuthRequest, res: Response): Promise<void> {
    const memberships = await ClassMember.find({ userId: req.user!.userId }).lean();
    const classIds = memberships.map((m) => m.classId);
    const [classes, openSessions] = await Promise.all([
        ClassModel.find({ _id: { $in: classIds } }).sort({ createdAt: -1 }),
        ClassSession.find({ classId: { $in: classIds }, open: true }),
    ]);

    const roleByClass = new Map(memberships.map((m) => [m.classId.toString(), m.role]));
    const sessionByClass = new Map(openSessions.map((s) => [s.classId.toString(), serializeSession(s)]));

    sendData(res, 200, {
        classes: classes.map((cls) =>
            serializeClass(cls, {
                role: roleByClass.get(cls._id.toString()),
                openSession: sessionByClass.get(cls._id.toString()) ?? null,
            }),
        ),
    });
}

// GET /api/classes/:joinCode: what the join link shows, for members and non-members.
export async function getClassByCode(req: AuthRequest, res: Response): Promise<void> {
    const cls = await loadClassByCode(String(req.params.joinCode));
    const [role, open, host] = await Promise.all([
        roleIn(cls._id, req.user!.userId),
        findOpenSession(cls._id),
        User.findById(cls.hostId).select('fullName').lean(),
    ]);
    sendData(res, 200, {
        class: serializeClass(cls, {
            role,
            hostName: host?.fullName ?? null,
            openSession: open ? serializeSession(open) : null,
        }),
    });
}

// POST /api/classes/:joinCode/join: become a student member (idempotent).
export async function joinClass(req: AuthRequest, res: Response): Promise<void> {
    const cls = await loadClassByCode(String(req.params.joinCode));
    const member = await ClassMember.findOneAndUpdate(
        { classId: cls._id, userId: req.user!.userId },
        { $setOnInsert: { role: 'student', joinedAt: new Date() } },
        { upsert: true, new: true },
    );
    sendData(res, 200, { class: serializeClass(cls, { role: member.role }) });
}

// GET /api/classes/:id/members: staff only. Names for the co-host picker.
export async function listMembers(req: AuthRequest, res: Response): Promise<void> {
    const cls = await loadClassById(String(req.params.id));
    await requireRole(cls, req.user!.userId, ['host', 'cohost']);

    const members = await ClassMember.find({ classId: cls._id }).sort({ role: 1, joinedAt: 1 }).limit(5000).lean();
    const users = await User.find({ _id: { $in: members.map((m) => m.userId) } })
        .select('fullName matricNumber department')
        .lean();
    const byId = new Map(users.map((u) => [u._id.toString(), u]));

    sendData(res, 200, {
        members: members.map((m) => {
            const user = byId.get(m.userId.toString());
            return {
                userId: m.userId.toString(),
                role: m.role,
                fullName: user?.fullName ?? 'Unknown',
                matricNumber: user?.matricNumber ?? null,
                department: user?.department ?? null,
                joinedAt: m.joinedAt,
            };
        }),
    });
}

/** Apply a role change to anyone currently in the class's live room. */
function broadcastRoleChange(req: AuthRequest, sessionId: string | null, userId: string, role: ClassRole) {
    const rt = getRealtime(req.app);
    rt.io.to(userChannel(userId)).emit('class:role', { role });
    if (!sessionId) return;
    rt.presence.setRole(sessionId, userId, role);
    const target = rt.io.in(userChannel(userId));
    if (isStaff(role)) target.socketsJoin(staffRoom(sessionId));
    else target.socketsLeave(staffRoom(sessionId));
}

async function changeCohost(req: AuthRequest, res: Response, role: 'cohost' | 'student'): Promise<void> {
    const cls = await loadClassById(String(req.params.id));
    await requireRole(cls, req.user!.userId, ['host']);

    const targetId = String(req.params.userId);
    if (!mongoose.isValidObjectId(targetId)) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');
    if (targetId === cls.hostId.toString()) {
        throw new AppError(400, 'VALIDATION_ERROR', 'The host cannot be made a co-host.');
    }

    const member = await ClassMember.findOneAndUpdate(
        { classId: cls._id, userId: targetId, role: { $ne: 'host' } },
        { $set: { role } },
        { new: true },
    );
    if (!member) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');

    const open = await findOpenSession(cls._id);
    broadcastRoleChange(req, open?._id.toString() ?? null, targetId, role);
    sendData(res, 200, { member: { userId: targetId, role } });
}

// PUT /api/classes/:id/cohosts/:userId: host only.
export const addCohost = (req: AuthRequest, res: Response) => changeCohost(req, res, 'cohost');
// DELETE /api/classes/:id/cohosts/:userId: host only.
export const removeCohost = (req: AuthRequest, res: Response) => changeCohost(req, res, 'student');

// POST /api/classes/:id/lobby: any member; creates a waiting session if none is open.
export async function enterLobby(req: AuthRequest, res: Response): Promise<void> {
    const cls = await loadClassById(String(req.params.id));
    await requireRole(cls, req.user!.userId, ['host', 'cohost', 'student']);
    const session = await openLobby(cls);
    sendData(res, 200, { session: serializeSession(session) });
}

// POST /api/classes/:id/sessions: host only; waiting -> live, or start directly.
export async function startClassSession(req: AuthRequest, res: Response): Promise<void> {
    const cls = await loadClassById(String(req.params.id));
    await requireRole(cls, req.user!.userId, ['host']);
    const session = await startSession(cls, req.user!.userId, getRealtime(req.app));
    sendData(res, 200, { session: serializeSession(session) });
}

export { loadClassById, requireRole, serializeClass };

// GET /api/classes/:id/sessions: any member; past and current sessions, newest first.
export async function listClassSessions(req: AuthRequest, res: Response): Promise<void> {
    const cls = await loadClassById(String(req.params.id));
    await requireRole(cls, req.user!.userId, ['host', 'cohost', 'student']);
    const sessions = await ClassSession.find({ classId: cls._id }).sort({ createdAt: -1 }).limit(100);
    sendData(res, 200, { sessions: sessions.map(serializeSession) });
}
