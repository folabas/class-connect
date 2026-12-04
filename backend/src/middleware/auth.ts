import type { NextFunction, Request, Response } from 'express';
import { verifyToken } from '../utils/jwt';
import { User } from '../models/User';

export interface AuthRequest<Params = any, ResBody = any, ReqBody = any, ReqQuery = any>
    extends Request<Params, ResBody, ReqBody, ReqQuery> {
    user?: {
        userId: string;
        email: string;
    };
}

/** Requires `Authorization: Bearer <jwt>` for a user that still exists. */
export async function authMiddleware(
    req: AuthRequest,
    res: Response,
    next: NextFunction,
): Promise<void> {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
        res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'No token provided.' });
        return;
    }

    try {
        const decoded = verifyToken(header.slice(7));
        const exists = await User.exists({ _id: decoded.userId });
        if (!exists) {
            res.status(401).json({
                success: false,
                code: 'UNAUTHORIZED',
                message: 'User no longer exists.',
            });
            return;
        }
        req.user = decoded;
        next();
    } catch {
        res.status(401).json({
            success: false,
            code: 'UNAUTHORIZED',
            message: 'Invalid or expired token.',
        });
    }
}

export const protect = authMiddleware;
