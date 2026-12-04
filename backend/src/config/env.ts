/**
 * Environment validation, run once at import.
 *
 * Missing or placeholder config is a startup failure rather than a silent
 * downgrade: a deploy that forgot JWT_SECRET must not boot and sign tokens with
 * a value anyone can read in the repository.
 */

import { z } from 'zod';

const optional = z
    .string()
    .optional()
    .transform((value) => (value && value.trim() !== '' ? value.trim() : undefined));

const schema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),

    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

    JWT_SECRET: z
        .string()
        .min(32, 'JWT_SECRET must be at least 32 characters')
        .refine(
            (value) => !/^(default|change|secret|your)/i.test(value),
            'JWT_SECRET looks like a placeholder; generate a real one',
        ),
    JWT_EXPIRE: z.string().default('7d'),

    /** Comma-separated origins allowed to call the API and open sockets. */
    ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),
    FRONTEND_URL: z.string().url().default('http://localhost:3000'),

    // ---- WebRTC ICE (STUN/TURN) ------------------------------------------
    STUN_URLS: z
        .string()
        .default('stun:stun.l.google.com:19302,stun:global.stun.twilio.com:3478'),
    TURN_URLS: optional,
    TURN_SECRET: optional,
    TURN_USERNAME: optional,
    TURN_PASSWORD: optional,

    /** Cloudflare Realtime TURN. Takes precedence over TURN_URLS when set. */
    CLOUDFLARE_TURN_KEY_ID: optional,
    CLOUDFLARE_TURN_API_TOKEN: optional,

    // ---- Cloudflare Realtime SFU (used from Phase 3) -----------------------
    /** Realtime app id and its secret token. The token never reaches a browser. */
    CLOUDFLARE_SFU_APP_ID: optional,
    CLOUDFLARE_SFU_APP_TOKEN: optional,
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    const issues = parsed.error.issues
        .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
        .join('\n');
    console.error(`\nInvalid environment configuration:\n${issues}\n`);
    console.error('See backend/env.example for the full list.\n');
    process.exit(1);
}

const raw = parsed.data;

const list = (value: string | undefined) =>
    (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);

export const env = {
    ...raw,
    allowedOrigins: list(raw.ALLOWED_ORIGINS),
    isProduction: raw.NODE_ENV === 'production',
    isTest: raw.NODE_ENV === 'test',

    stunUrls: list(raw.STUN_URLS),
    turnUrls: list(raw.TURN_URLS),
    /** TURN is usable: Cloudflare, or URLs plus a secret or credential pair. */
    turnEnabled: Boolean(
        (raw.CLOUDFLARE_TURN_KEY_ID && raw.CLOUDFLARE_TURN_API_TOKEN) ||
            (raw.TURN_URLS && (raw.TURN_SECRET || (raw.TURN_USERNAME && raw.TURN_PASSWORD))),
    ),
    /** Cloudflare SFU credentials present. Media endpoints arrive in Phase 3. */
    sfuEnabled: Boolean(raw.CLOUDFLARE_SFU_APP_ID && raw.CLOUDFLARE_SFU_APP_TOKEN),
};

export type Env = typeof env;
