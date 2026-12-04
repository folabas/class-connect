import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';

export interface TokenPayload {
    userId: string;
    email: string;
}

/**
 * Signs with the validated secret. There is deliberately no hardcoded fallback
 * secret; env.ts refuses to boot without a real JWT_SECRET.
 */
export function generateToken(payload: TokenPayload): string {
    return jwt.sign(payload, env.JWT_SECRET, {
        expiresIn: env.JWT_EXPIRE as SignOptions['expiresIn'],
    });
}

export function verifyToken(token: string): TokenPayload {
    const decoded = jwt.verify(token, env.JWT_SECRET) as TokenPayload & jwt.JwtPayload;
    return { userId: decoded.userId, email: decoded.email };
}
