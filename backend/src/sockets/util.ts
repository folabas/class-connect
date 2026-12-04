import mongoose from 'mongoose';
import { AppError } from '../utils/errors';
import type { ErrorCode } from '../utils/http';

export interface SocketData {
    userId: string;
    email: string;
    fullName: string;
    /** Last packet from this client (including ping replies): when we last knew it was alive. */
    lastSeenAt: number;
}

export type AckResult<T = unknown> =
    | ({ ok: true } & T)
    | { ok: false; code: ErrorCode; message: string; retryAfterMs?: number };
type Ack<T = unknown> = (result: AckResult<T>) => void;

/** A rate-limit style error that tells the client when to try again. */
export class RetryError extends AppError {
    constructor(code: ErrorCode, message: string, public readonly retryAfterMs: number) {
        super(429, code, message);
    }
}

export function sessionIdFrom(payload: unknown): string {
    const id = String((payload as { sessionId?: unknown })?.sessionId ?? '');
    if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found.');
    return id;
}

export function userIdFrom(payload: unknown): string {
    const id = String((payload as { userId?: unknown })?.userId ?? '');
    if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'NOT_A_MEMBER', 'That person is not in this class.');
    return id;
}

/** Run a handler and always answer the ack, mapping AppError to its code. */
export function handle<T>(ack: unknown, work: () => Promise<T>) {
    const reply: Ack<T> = typeof ack === 'function' ? (ack as Ack<T>) : () => undefined;
    work()
        .then((result) => reply({ ok: true, ...(result as object) } as AckResult<T>))
        .catch((error: unknown) => {
            if (error instanceof RetryError) {
                reply({ ok: false, code: error.code, message: error.message, retryAfterMs: error.retryAfterMs });
            } else if (error instanceof AppError) {
                reply({ ok: false, code: error.code, message: error.message });
            } else {
                console.error('Socket handler failed:', error);
                reply({ ok: false, code: 'INTERNAL_ERROR', message: 'Something went wrong.' });
            }
        });
}
