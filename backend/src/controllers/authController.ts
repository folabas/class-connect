import type { Request, Response } from 'express';
import { z } from 'zod';
import { User, toPublicUser } from '../models/User';
import { generateToken } from '../utils/jwt';
import { sendData, sendError, zodFieldErrors } from '../utils/http';
import type { AuthRequest } from '../middleware/auth';
import {
    DEPARTMENTS,
    MATRIC_EXAMPLE,
    MATRIC_PATTERN,
    isDepartmentCode,
    isValidMatric,
    normalizeMatric,
} from '../config/institution';

/* ------------------------------------------------------------------------ */
/* Schemas                                                                  */
/* ------------------------------------------------------------------------ */

const registerSchema = z.object({
    fullName: z.string().trim().min(2, 'Enter your full name').max(120, 'Name is too long'),
    email: z.string().trim().toLowerCase().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    matricNumber: z.string().min(1, 'Matric number is required'),
    department: z.string().trim().min(1, 'Choose your department'),
});

const loginSchema = z.object({
    /** Email address or matric number, any case. */
    identifier: z.string().trim().min(1, 'Enter your email or matric number'),
    password: z.string().min(1, 'Enter your password'),
});

/** Mongo duplicate-key error, raised when two sign-ups race past the pre-check. */
function duplicateKeyField(error: unknown): string | null {
    const e = error as { code?: number; keyPattern?: Record<string, unknown> };
    if (e?.code !== 11000) return null;
    return Object.keys(e.keyPattern ?? {})[0] ?? 'unknown';
}

function issueToken(user: { _id: unknown; email: string }) {
    return generateToken({ userId: String(user._id), email: user.email });
}

/* ------------------------------------------------------------------------ */
/* Handlers                                                                 */
/* ------------------------------------------------------------------------ */

// GET /api/institution (public)
export function getInstitution(_req: Request, res: Response): void {
    sendData(res, 200, {
        departments: DEPARTMENTS,
        matric: { pattern: MATRIC_PATTERN.source, example: MATRIC_EXAMPLE },
    });
}

// POST /api/auth/register (public)
export async function register(req: Request, res: Response): Promise<void> {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', zodFieldErrors(parsed.error));
        return;
    }

    const { fullName, email, password, department } = parsed.data;
    const matricNumber = normalizeMatric(parsed.data.matricNumber);

    if (!isValidMatric(matricNumber)) {
        sendError(res, 400, 'INVALID_MATRIC', `Matric number must look like ${MATRIC_EXAMPLE}.`, {
            matricNumber: `Must look like ${MATRIC_EXAMPLE}`,
        });
        return;
    }
    if (!isDepartmentCode(department)) {
        sendError(res, 400, 'INVALID_DEPARTMENT', 'Choose a department from the list.', {
            department: 'Choose a department from the list',
        });
        return;
    }

    // Friendly pre-check. The unique indexes are the real guarantee (see catch).
    const [emailTaken, matricTaken] = await Promise.all([
        User.exists({ email }),
        User.exists({ matricNumber }),
    ]);
    if (matricTaken) {
        sendError(res, 409, 'MATRIC_TAKEN', 'An account with this matric number already exists.', {
            matricNumber: 'Already registered',
        });
        return;
    }
    if (emailTaken) {
        sendError(res, 409, 'EMAIL_TAKEN', 'An account with this email already exists.', {
            email: 'Already registered',
        });
        return;
    }

    try {
        const user = await User.create({ fullName, email, password, matricNumber, department });
        sendData(res, 201, { token: issueToken(user), user: toPublicUser(user) });
    } catch (error) {
        const field = duplicateKeyField(error);
        if (field === 'matricNumber') {
            sendError(res, 409, 'MATRIC_TAKEN', 'An account with this matric number already exists.', {
                matricNumber: 'Already registered',
            });
            return;
        }
        if (field === 'email') {
            sendError(res, 409, 'EMAIL_TAKEN', 'An account with this email already exists.', {
                email: 'Already registered',
            });
            return;
        }
        throw error;
    }
}

// POST /api/auth/login (public)
export async function login(req: Request, res: Response): Promise<void> {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', zodFieldErrors(parsed.error));
        return;
    }

    const { identifier, password } = parsed.data;
    const query = identifier.includes('@')
        ? { email: identifier.toLowerCase() }
        : { matricNumber: normalizeMatric(identifier) };

    const user = await User.findOne(query).select('+password');

    // One message for "no such user" and "wrong password", so the login form
    // cannot be used to discover which matric numbers are registered.
    if (!user || !(await user.comparePassword(password))) {
        sendError(res, 401, 'INVALID_CREDENTIALS', 'Incorrect email/matric number or password.');
        return;
    }

    sendData(res, 200, { token: issueToken(user), user: toPublicUser(user) });
}

// GET /api/auth/me
export async function me(req: AuthRequest, res: Response): Promise<void> {
    const user = await User.findById(req.user!.userId);
    if (!user) {
        sendError(res, 401, 'UNAUTHORIZED', 'User no longer exists.');
        return;
    }
    sendData(res, 200, { user: toPublicUser(user) });
}

const updateProfileSchema = z.object({
    fullName: z.string().trim().min(2, 'Enter your full name').max(120, 'Name is too long'),
    department: z.string().trim().min(1, 'Choose your department'),
});

// PATCH /api/auth/me
export async function updateMe(req: AuthRequest, res: Response): Promise<void> {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', zodFieldErrors(parsed.error));
        return;
    }

    const { fullName, department } = parsed.data;
    if (!isDepartmentCode(department)) {
        sendError(res, 400, 'INVALID_DEPARTMENT', 'Choose a department from the list.', {
            department: 'Choose a department from the list',
        });
        return;
    }

    const user = await User.findById(req.user!.userId);
    if (!user) {
        sendError(res, 401, 'UNAUTHORIZED', 'User no longer exists.');
        return;
    }

    user.fullName = fullName;
    user.department = department;
    await user.save();

    sendData(res, 200, { user: toPublicUser(user) });
}

const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

// POST /api/auth/password
export async function changePassword(req: AuthRequest, res: Response): Promise<void> {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
        sendError(res, 400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', zodFieldErrors(parsed.error));
        return;
    }

    const user = await User.findById(req.user!.userId).select('+password');
    if (!user) {
        sendError(res, 401, 'UNAUTHORIZED', 'User no longer exists.');
        return;
    }

    if (!(await user.comparePassword(parsed.data.currentPassword))) {
        sendError(res, 400, 'INVALID_CREDENTIALS', 'Current password is incorrect.', {
            currentPassword: 'Current password is incorrect',
        });
        return;
    }

    user.password = parsed.data.newPassword;
    await user.save();

    sendData(res, 200, { updated: true });
}
