import type { Response } from 'express';
import type { ZodError } from 'zod';

/** Machine-readable error codes. Full list: docs/06-API-AND-EVENTS.md section 6.3. */
export type ErrorCode =
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'VALIDATION_ERROR'
    | 'INVALID_MATRIC'
    | 'INVALID_DEPARTMENT'
    | 'EMAIL_TAKEN'
    | 'MATRIC_TAKEN'
    | 'INVALID_CREDENTIALS'
    | 'CLASS_NOT_FOUND'
    | 'SESSION_NOT_FOUND'
    | 'SESSION_NOT_OPEN'
    | 'SESSION_ALREADY_LIVE'
    | 'NOT_A_MEMBER'
    | 'ROOM_LOCKED'
    | 'ROOM_FULL'
    | 'NOT_IN_SESSION'
    | 'REMOVED_FROM_SESSION'
    | 'MEDIA_NOT_PERMITTED'
    | 'SFU_UNAVAILABLE'
    | 'SFU_ERROR'
    | 'CHAT_DISABLED'
    | 'SLOW_MODE'
    | 'RATE_LIMITED'
    | 'INTERNAL_ERROR';

export function sendError(
    res: Response,
    status: number,
    code: ErrorCode,
    message: string,
    fields?: Record<string, string>,
): void {
    res.status(status).json({ success: false, code, message, ...(fields ? { fields } : {}) });
}

export function sendData<T>(res: Response, status: number, data: T): void {
    res.status(status).json({ success: true, data });
}

/** First message per field, for forms to show next to each input. */
export function zodFieldErrors(error: ZodError): Record<string, string> {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) {
        const key = issue.path.join('.') || '_';
        if (!fields[key]) fields[key] = issue.message;
    }
    return fields;
}
