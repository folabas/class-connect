import type { ErrorCode } from './http';

/**
 * An expected failure with an HTTP status and machine code. Thrown from
 * services; the app's error handler (and socket acks) turn it into the
 * standard `{ success: false, code, message }` shape.
 */
export class AppError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: ErrorCode,
        message: string,
    ) {
        super(message);
        this.name = 'AppError';
    }
}

/** Mongo duplicate-key error (unique index violation). */
export function isDuplicateKey(error: unknown): boolean {
    return (error as { code?: number })?.code === 11000;
}
