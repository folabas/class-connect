import crypto from 'crypto';

/**
 * Join codes are read aloud in lectures and typed on phones, so the alphabet
 * drops look-alikes (0/O, 1/I/L) and vowels (no accidental words).
 */
const ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ';
export const JOIN_CODE_LENGTH = 6;

/** 28^6 ≈ 480 million codes; collisions are retried by the caller. */
export function generateJoinCode(): string {
    const bytes = crypto.randomBytes(JOIN_CODE_LENGTH);
    let code = '';
    for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length];
    return code;
}

/** Accepts "k7qm-4p", " K7QM4P " etc. */
export function normalizeJoinCode(value: string): string {
    return value.toUpperCase().replace(/[^0-9A-Z]/g, '');
}
