/**
 * Edit profile (PATCH /api/auth/me) and change password (POST /api/auth/password),
 * added in the UI overhaul.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    apiClient,
    connectDatabase,
    disconnectDatabase,
    registerUser,
    resetDatabase,
    startTestServer,
    TEST_PASSWORD,
    type TestServer,
} from './helpers';
import { User } from '../src/models/User';

let server: TestServer;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
    await connectDatabase();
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

describe('PATCH /api/auth/me', () => {
    it('updates name and department, and leaves matric number and email alone', async () => {
        const user = await registerUser(api, { fullName: 'Old Name', department: 'CSC' });

        const res = await api('/api/auth/me', { method: 'PATCH', token: user.token, body: { fullName: '  New Name  ', department: 'CYB' } });

        expect(res.status).toBe(200);
        expect(res.body.data.user).toMatchObject({ fullName: 'New Name', department: 'CYB', email: user.email, matricNumber: user.matricNumber });
        const stored = await User.findById(user.userId).lean();
        expect(stored).toMatchObject({ fullName: 'New Name', department: 'CYB', matricNumber: user.matricNumber });
    });

    it('ignores attempts to change matric number or email through this endpoint', async () => {
        const user = await registerUser(api);
        await api('/api/auth/me', {
            method: 'PATCH',
            token: user.token,
            body: { fullName: 'Same Person', department: 'CSC', matricNumber: 'LCU/UG/23/11111', email: 'other@test.local' },
        });
        const stored = await User.findById(user.userId).lean();
        expect(stored?.matricNumber).toBe(user.matricNumber);
        expect(stored?.email).toBe(user.email);
    });

    it('rejects an unknown department and a too-short name', async () => {
        const user = await registerUser(api);
        const badDept = await api('/api/auth/me', { method: 'PATCH', token: user.token, body: { fullName: 'Valid Name', department: 'XYZ' } });
        expect(badDept.status).toBe(400);
        expect(badDept.body.code).toBe('INVALID_DEPARTMENT');

        const badName = await api('/api/auth/me', { method: 'PATCH', token: user.token, body: { fullName: 'A', department: 'CSC' } });
        expect(badName.status).toBe(400);
        expect(badName.body.fields.fullName).toBeTruthy();
    });

    it('requires sign-in', async () => {
        const res = await api('/api/auth/me', { method: 'PATCH', body: { fullName: 'No Token', department: 'CSC' } });
        expect(res.status).toBe(401);
    });
});

describe('POST /api/auth/password', () => {
    const login = (identifier: string, password: string) => api('/api/auth/login', { method: 'POST', body: { identifier, password } });

    it('changes the password: new one works, old one stops working', async () => {
        const user = await registerUser(api);
        const res = await api('/api/auth/password', {
            method: 'POST',
            token: user.token,
            body: { currentPassword: TEST_PASSWORD, newPassword: 'brand-new-password-99' },
        });

        expect(res.status).toBe(200);
        expect((await login(user.email, 'brand-new-password-99')).status).toBe(200);
        expect((await login(user.email, TEST_PASSWORD)).status).toBe(401);

        const stored = await User.findById(user.userId).select('+password').lean();
        expect(stored?.password).toMatch(/^\$2[aby]\$/); // stored hashed, not as typed
    });

    it('refuses a wrong current password and a short new one', async () => {
        const user = await registerUser(api);
        const wrong = await api('/api/auth/password', {
            method: 'POST',
            token: user.token,
            body: { currentPassword: 'not-my-password', newPassword: 'brand-new-password-99' },
        });
        expect(wrong.status).toBe(400);
        expect(wrong.body.code).toBe('INVALID_CREDENTIALS');

        const short = await api('/api/auth/password', { method: 'POST', token: user.token, body: { currentPassword: TEST_PASSWORD, newPassword: 'short' } });
        expect(short.status).toBe(400);
        expect(short.body.fields.newPassword).toBeTruthy();

        expect((await login(user.email, TEST_PASSWORD)).status).toBe(200); // unchanged
    });

    it('requires sign-in', async () => {
        const res = await api('/api/auth/password', { method: 'POST', body: { currentPassword: 'x', newPassword: 'longer-password' } });
        expect(res.status).toBe(401);
    });

    it('limits guessing the current password with a stolen sign-in (per account)', async () => {
        const user = await registerUser(api);
        const other = await registerUser(api);
        process.env.FORCE_RATE_LIMIT = 'true';
        try {
            const statuses: number[] = [];
            for (let i = 0; i < 6; i += 1) {
                const r = await api('/api/auth/password', {
                    method: 'POST',
                    token: user.token,
                    body: { currentPassword: `guess-${i}`, newPassword: 'brand-new-password-99' },
                });
                statuses.push(r.status);
            }
            expect(statuses.slice(0, 5).every((s) => s === 400)).toBe(true);
            expect(statuses[5]).toBe(429);

            // Another account from the same network is unaffected (campus NAT).
            const otherTry = await api('/api/auth/password', {
                method: 'POST',
                token: other.token,
                body: { currentPassword: 'guess', newPassword: 'brand-new-password-99' },
            });
            expect(otherTry.status).toBe(400);
        } finally {
            delete process.env.FORCE_RATE_LIMIT;
        }
    }, 60_000);
});
