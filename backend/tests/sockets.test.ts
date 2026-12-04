/**
 * Socket.IO handshake. Identity must come from the JWT, never the client.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connectClient } from 'socket.io-client';
import {
    connectDatabase,
    createTestUser,
    disconnectDatabase,
    openSocket,
    resetDatabase,
    startTestServer,
    waitFor,
    type TestServer,
} from './helpers';

let server: TestServer;

beforeAll(async () => {
    await connectDatabase();
    server = await startTestServer();
});

afterAll(async () => {
    await server.close();
    await disconnectDatabase();
});

beforeEach(async () => {
    await resetDatabase();
});

describe('socket handshake', () => {
    it('refuses a connection without a token', async () => {
        const { socket, error } = await openSocket(server.baseUrl);
        expect(error).toBe('Authentication required');
        socket.close();
    });

    it('refuses a forged token', async () => {
        const { socket, error } = await openSocket(server.baseUrl, 'not-a-real-jwt');
        expect(error).toBe('Invalid or expired token');
        socket.close();
    });

    it('accepts a valid token and reports the identity the server resolved', async () => {
        const user = await createTestUser('Ada Lovelace');

        // The server greets immediately on connection, so the listener must be
        // attached before the handshake completes or the event is missed.
        const socket = connectClient(server.baseUrl, {
            auth: { token: user.token },
            transports: ['websocket'],
            reconnection: false,
        });
        const hello = await waitFor(socket, 'session:hello');

        expect(socket.connected).toBe(true);
        expect(hello).toEqual({ userId: user.userId, fullName: 'Ada Lovelace' });
        socket.close();
    });

    it('refuses a valid token for a user that no longer exists', async () => {
        const user = await createTestUser();
        await resetDatabase();

        const { socket, error } = await openSocket(server.baseUrl, user.token);
        expect(error).toBe('Account no longer exists');
        socket.close();
    });
});
