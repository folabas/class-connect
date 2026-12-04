/**
 * Phase 7 hardening: limits that must hold for a 500-student class behind one
 * campus IP, and flood protection on sockets.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    apiClient,
    connectDatabase,
    createLiveClass,
    disconnectDatabase,
    emitWithAck,
    openSocket,
    registerUser,
    resetDatabase,
    startTestServer,
    TEST_PASSWORD,
    wait,
    type TestServer,
} from './helpers';

let server: TestServer;
let api: ReturnType<typeof apiClient>;

beforeAll(async () => {
    await connectDatabase();
    server = await startTestServer({ presenceFlushMs: 50 });
    api = apiClient(server.baseUrl);
});

afterAll(async () => {
    await server.close();
    await disconnectDatabase();
});

beforeEach(async () => {
    await resetDatabase();
});

describe('rate limits on a shared campus IP', () => {
    it('lets many different students sign in from one IP, but limits guessing one account', async () => {
        const users = await Promise.all(Array.from({ length: 12 }, () => registerUser(api)));
        process.env.FORCE_RATE_LIMIT = 'true';
        try {
            // 12 different students from the same IP: all fine (old per-IP limit was 10).
            for (const u of users) {
                const r = await api('/api/auth/login', { method: 'POST', body: { identifier: u.email, password: TEST_PASSWORD } });
                expect(r.status).toBe(200);
            }
            // One account guessed 11 times: blocked on the 11th.
            const statuses: number[] = [];
            for (let i = 0; i < 11; i += 1) {
                const r = await api('/api/auth/login', { method: 'POST', body: { identifier: users[0].email, password: 'wrong-guess' } });
                statuses.push(r.status);
            }
            expect(statuses.filter((s) => s === 401)).toHaveLength(9); // first login above used 1 of 10
            expect(statuses.at(-1)).toBe(429);
        } finally {
            delete process.env.FORCE_RATE_LIMIT;
        }
    }, 120_000);
});

describe('socket flood protection', () => {
    it('drops events beyond the per-connection budget', async () => {
        const live = await createLiveClass(api);
        const { socket } = await openSocket(server.baseUrl, live.student.token);
        const replies = await Promise.all(
            Array.from({ length: 60 }, () => emitWithAck(socket, 'hand:raise', { sessionId: live.sessionId })),
        );

        const limited = replies.filter((r) => r.code === 'RATE_LIMITED').length;
        expect(limited).toBeGreaterThan(20); // burst of 30 allowed, the rest refused
        expect(limited).toBeLessThan(35);
        await wait(50);
        socket.close();
    });
});
