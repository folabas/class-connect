/**
 * Rate limits. Active in production, or anywhere with FORCE_RATE_LIMIT=true.
 *
 * Campus networks put hundreds of students behind ONE public IP (NAT). A
 * per-IP limit sized for one person would lock a whole lecture hall out at
 * 9:00, so:
 *  - signed-in traffic is limited per ACCOUNT, not per IP;
 *  - login/register are limited per IP + identifier (stops guessing one
 *    account's password) under a much looser per-IP ceiling (stops a single
 *    machine hammering everyone).
 */

import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env';
import { verifyToken } from '../utils/jwt';

const shared = {
    standardHeaders: true as const,
    legacyHeaders: false as const,
    // Rate limiting a local dev loop just gets in the way.
    skip: () => !env.isProduction && process.env.FORCE_RATE_LIMIT !== 'true',
};

const ip = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

/** The signed-in user's id if the bearer token is valid, else the client IP. */
function accountOrIp(req: Request): string {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
        try {
            return `user:${verifyToken(header.slice(7)).userId}`;
        } catch {
            /* fall through: invalid tokens are limited by IP */
        }
    }
    return `ip:${ip(req)}`;
}

/** Normalised identifier from a login/register body (email or matric). */
function identifier(req: Request): string {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const raw = String(body.identifier ?? body.email ?? body.matricNumber ?? '');
    return raw.trim().toLowerCase().replace(/\s+/g, '').slice(0, 100);
}

/** Everything under /api: generous per account; an abuse ceiling, not a quota. */
export const apiLimiter = rateLimit({
    ...shared,
    windowMs: 15 * 60 * 1000,
    limit: 2000,
    keyGenerator: accountOrIp,
    message: { success: false, code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' },
});

/** Login/register attempts for one account from one network. */
export const authLimiter = rateLimit({
    ...shared,
    windowMs: 15 * 60 * 1000,
    limit: 10,
    keyGenerator: (req) => `${ip(req)}|${identifier(req)}`,
    message: { success: false, code: 'RATE_LIMITED', message: 'Too many attempts. Please try again in a few minutes.' },
});

/** All login/register traffic from one IP: room for a full lecture hall signing in. */
export const authIpLimiter = rateLimit({
    ...shared,
    windowMs: 15 * 60 * 1000,
    limit: 3000,
    keyGenerator: ip,
    message: { success: false, code: 'RATE_LIMITED', message: 'Too many sign-in attempts from this network. Please try again shortly.' },
});

/**
 * Change password: the current password is required, so without a limit a
 * stolen sign-in token could be used to guess it. Per account, not per IP.
 */
export const passwordChangeLimiter = rateLimit({
    ...shared,
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: accountOrIp,
    message: { success: false, code: 'RATE_LIMITED', message: 'Too many password attempts. Please try again in a few minutes.' },
});

/** State-changing endpoints that create records (e.g. new classes), per account. */
export const writeLimiter = rateLimit({
    ...shared,
    windowMs: 60 * 1000,
    limit: 30,
    keyGenerator: accountOrIp,
    message: { success: false, code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' },
});
