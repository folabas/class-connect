/**
 * Phase 1: accounts. Covers every "done when" item in docs/08-BUILD-PLAN.md.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    apiClient,
    connectDatabase,
    disconnectDatabase,
    nextMatric,
    registerUser,
    resetDatabase,
    signupBody,
    startTestServer,
    TEST_PASSWORD,
    type TestServer,
} from './helpers';
import { User } from '../src/models/User';

let server: TestServer;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
    await connectDatabase();
    // Unique indexes must exist before the duplicate/race tests run.
    await User.init();
    server = await startTestServer();
    api = apiClient(server.baseUrl);
});

afterAll(async () => {
    await server.close();
    await disconnectDatabase();
});

beforeEach(async () => {
    await resetDatabase();
});

const register = (body: Record<string, unknown>) =>
    api('/api/auth/register', { method: 'POST', body });

describe('GET /api/institution', () => {
    it('serves the department list and matric format for the sign-up form', async () => {
        const result = await api('/api/institution');

        expect(result.status).toBe(200);
        expect(result.body.data.departments.length).toBeGreaterThan(0);
        expect(result.body.data.departments[0]).toEqual(
            expect.objectContaining({ code: expect.any(String), name: expect.any(String) }),
        );
        expect(result.body.data.matric.example).toBe('LCU/UG/23/25792');
    });
});

describe('POST /api/auth/register', () => {
    it('accepts lower-case matric input and stores it upper-case', async () => {
        const result = await register(signupBody({ matricNumber: 'lcu/ug/23/25792' }));

        expect(result.status).toBe(201);
        expect(result.body.data.token).toEqual(expect.any(String));
        expect(result.body.data.user.matricNumber).toBe('LCU/UG/23/25792');

        const stored = await User.findOne({ matricNumber: 'LCU/UG/23/25792' }).lean();
        expect(stored).toBeTruthy();
    });

    it('never returns the password, and stores only a hash', async () => {
        const body = signupBody();
        const result = await register(body);

        expect(JSON.stringify(result.body)).not.toContain(TEST_PASSWORD);
        const stored = await User.findOne({ email: body.email }).select('+password').lean();
        expect(stored?.password).not.toBe(TEST_PASSWORD);
        expect(stored?.password).toMatch(/^\$2[aby]\$/);
    });

    it.each([
        ['  lcu / ug / 23 / 25792 ', 'LCU/UG/23/25792'],
        ['LCU/PG/22/123', 'LCU/PG/22/123'],
        ['LCU/UG/19/123456', 'LCU/UG/19/123456'],
    ])('accepts matric variant %j as %s', async (input, stored) => {
        const result = await register(signupBody({ matricNumber: input }));
        expect(result.status).toBe(201);
        expect(result.body.data.user.matricNumber).toBe(stored);
    });

    it.each([
        'CSC/2021/001', // wrong institution / shape
        'LCU/UG/2023/25792', // 4-digit year
        'LCU/UG/23/12', // serial too short
        'LCU/UG/23/1234567', // serial too long
        'LCU/U1/23/25792', // digits in programme
        'LCU-UG-23-25792', // wrong separator
    ])('rejects malformed matric %j with INVALID_MATRIC', async (matricNumber) => {
        const result = await register(signupBody({ matricNumber }));

        expect(result.status).toBe(400);
        expect(result.body.code).toBe('INVALID_MATRIC');
        expect(result.body.fields.matricNumber).toBeTruthy();
    });

    it('rejects an unknown department with INVALID_DEPARTMENT', async () => {
        const result = await register(signupBody({ department: 'XYZ' }));

        expect(result.status).toBe(400);
        expect(result.body.code).toBe('INVALID_DEPARTMENT');
    });

    it('reports every missing field with VALIDATION_ERROR', async () => {
        const result = await register({});

        expect(result.status).toBe(400);
        expect(result.body.code).toBe('VALIDATION_ERROR');
        expect(Object.keys(result.body.fields)).toEqual(
            expect.arrayContaining(['fullName', 'email', 'password', 'matricNumber', 'department']),
        );
    });

    it('rejects a short password', async () => {
        const result = await register(signupBody({ password: 'short' }));

        expect(result.status).toBe(400);
        expect(result.body.fields.password).toBeTruthy();
    });

    it('rejects a duplicate matric number, even typed in a different case', async () => {
        await register(signupBody({ matricNumber: 'LCU/UG/23/25792' }));
        const result = await register(signupBody({ matricNumber: 'lcu/ug/23/25792' }));

        expect(result.status).toBe(409);
        expect(result.body.code).toBe('MATRIC_TAKEN');
    });

    it('rejects a duplicate email, even typed in a different case', async () => {
        await register(signupBody({ email: 'ada@test.local' }));
        const result = await register(signupBody({ email: 'ADA@Test.Local' }));

        expect(result.status).toBe(409);
        expect(result.body.code).toBe('EMAIL_TAKEN');
    });

    it('lets only one of two simultaneous sign-ups with the same matric succeed', async () => {
        // Both pass the friendly pre-check; the unique index must decide.
        const matricNumber = nextMatric();
        const results = await Promise.all([
            register(signupBody({ matricNumber })),
            register(signupBody({ matricNumber })),
        ]);

        const statuses = results.map((r) => r.status).sort();
        expect(statuses).toEqual([201, 409]);
        expect(results.find((r) => r.status === 409)?.body.code).toBe('MATRIC_TAKEN');
        expect(await User.countDocuments({ matricNumber })).toBe(1);
    });
});

describe('POST /api/auth/login', () => {
    const login = (identifier: string, password = TEST_PASSWORD) =>
        api('/api/auth/login', { method: 'POST', body: { identifier, password } });

    it('logs in by email, in any case', async () => {
        const user = await registerUser(api, { email: 'grace@test.local' });
        const result = await login('GRACE@test.local');

        expect(result.status).toBe(200);
        expect(result.body.data.user.id).toBe(user.userId);
        expect(result.body.data.token).toEqual(expect.any(String));
    });

    it('logs in by matric number, typed in lower case', async () => {
        const user = await registerUser(api, { matricNumber: 'LCU/UG/23/25792' });
        const result = await login('lcu/ug/23/25792');

        expect(result.status).toBe(200);
        expect(result.body.data.user.id).toBe(user.userId);
    });

    it('gives the same answer for a wrong password and an unknown account', async () => {
        await registerUser(api, { matricNumber: 'LCU/UG/23/25792' });

        const wrongPassword = await login('LCU/UG/23/25792', 'not-the-password');
        const unknown = await login('LCU/UG/23/99999');

        for (const result of [wrongPassword, unknown]) {
            expect(result.status).toBe(401);
            expect(result.body.code).toBe('INVALID_CREDENTIALS');
        }
        expect(wrongPassword.body.message).toBe(unknown.body.message);
    });

    it('requires both fields', async () => {
        const result = await api('/api/auth/login', { method: 'POST', body: {} });

        expect(result.status).toBe(400);
        expect(result.body.code).toBe('VALIDATION_ERROR');
    });
});

describe('GET /api/auth/me', () => {
    it('returns the signed-in user profile', async () => {
        const user = await registerUser(api, {
            fullName: 'Ada Lovelace',
            matricNumber: 'LCU/UG/23/25792',
            department: 'CSC',
        });

        const result = await api('/api/auth/me', { token: user.token });

        expect(result.status).toBe(200);
        expect(result.body.data.user).toMatchObject({
            id: user.userId,
            fullName: 'Ada Lovelace',
            matricNumber: 'LCU/UG/23/25792',
            department: 'CSC',
        });
        expect(result.body.data.user.password).toBeUndefined();
    });

    it('requires a token', async () => {
        const result = await api('/api/auth/me');
        expect(result.status).toBe(401);
    });
});

describe('rate limiting', () => {
    it('blocks repeated login attempts from one IP', async () => {
        process.env.FORCE_RATE_LIMIT = 'true';
        try {
            const statuses: number[] = [];
            for (let i = 0; i < 11; i += 1) {
                const result = await api('/api/auth/login', {
                    method: 'POST',
                    body: { identifier: 'LCU/UG/23/99999', password: 'wrong-password' },
                });
                statuses.push(result.status);
            }
            expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
            expect(statuses[10]).toBe(429);
        } finally {
            delete process.env.FORCE_RATE_LIMIT;
        }
    });
});
