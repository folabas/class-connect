/**
 * Shared test scaffolding: boot a real server on an ephemeral port, create real
 * users, and open authenticated sockets against it.
 */

import mongoose from 'mongoose';
import { io as connectClient, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'net';
import { createApp, type AppOptions } from '../src/app';
import type { Realtime } from '../src/services/realtime';

export interface TestServer {
    baseUrl: string;
    realtime: Realtime;
    close(): Promise<void>;
}

/** Boot the app on port 0 so runs cannot collide. */
export async function startTestServer(options: AppOptions = {}): Promise<TestServer> {
    const { httpServer, io, realtime } = createApp(options);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const { port } = httpServer.address() as AddressInfo;

    return {
        baseUrl: `http://127.0.0.1:${port}`,
        realtime,
        close: () =>
            new Promise<void>((resolve) => {
                realtime.presence.stop();
                io.close();
                httpServer.close(() => resolve());
            }),
    };
}

export async function connectDatabase() {
    if (mongoose.connection.readyState === 0) {
        await mongoose.connect(process.env.MONGODB_URI as string);
    }
}

/** Empty every collection so each test starts from a known state. */
export async function resetDatabase() {
    const { db } = mongoose.connection;
    if (!db) return;
    const collections = await db.listCollections().toArray();
    await Promise.all(collections.map((c) => db.collection(c.name).deleteMany({})));
}

export async function disconnectDatabase() {
    await mongoose.disconnect();
}

export interface ApiResult<T = any> {
    status: number;
    body: T & { success?: boolean; message?: string; code?: string; data?: any; [key: string]: any };
}

export function apiClient(baseUrl: string) {
    return async function api<T = any>(
        path: string,
        options: { method?: string; body?: unknown; token?: string } = {},
    ): Promise<ApiResult<T>> {
        const response = await fetch(`${baseUrl}${path}`, {
            method: options.method ?? 'GET',
            headers: {
                'Content-Type': 'application/json',
                ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
            },
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });

        const text = await response.text();
        let body: any = null;
        if (text) {
            try {
                body = JSON.parse(text);
            } catch {
                body = text;
            }
        }
        return { status: response.status, body };
    };
}

export interface TestUser {
    userId: string;
    email: string;
    fullName: string;
    token: string;
}

let userCounter = 0;
// Random start so matric numbers do not collide across runs that skip a reset.
let matricSerial = 100000 + Math.floor(Math.random() * 800000);

export const TEST_PASSWORD = 'test-password-1234';

/** A unique, valid matric number, e.g. LCU/UG/23/512345. */
export function nextMatric(): string {
    matricSerial += 1;
    return `LCU/UG/23/${matricSerial}`;
}

/** A complete, valid sign-up body. Override any field per test. */
export function signupBody(overrides: Record<string, unknown> = {}) {
    return {
        fullName: 'Test Student',
        email: `user-${Date.now()}-${(userCounter += 1)}@test.local`,
        password: TEST_PASSWORD,
        matricNumber: nextMatric(),
        department: 'CSC',
        ...overrides,
    };
}

/**
 * Create a user directly in the database and sign a token for it. Faster than
 * the HTTP route; use registerUser() when the route itself is under test.
 */
export async function createTestUser(fullName = 'Test User'): Promise<TestUser> {
    const { User } = await import('../src/models/User');
    const { generateToken } = await import('../src/utils/jwt');

    const body = signupBody({ fullName });
    const user = await User.create(body);
    const userId = user._id.toString();
    return { userId, email: user.email, fullName, token: generateToken({ userId, email: user.email }) };
}

/** Register through POST /api/auth/register. */
export async function registerUser(
    api: ReturnType<typeof apiClient>,
    overrides: Record<string, unknown> = {},
): Promise<TestUser & { matricNumber: string }> {
    const body = signupBody(overrides);
    const result = await api('/api/auth/register', { method: 'POST', body });
    if (result.status !== 201) {
        throw new Error(`registerUser failed: ${JSON.stringify(result.body)}`);
    }
    const { token, user } = result.body.data;
    return { userId: user.id, email: user.email, fullName: user.fullName, matricNumber: user.matricNumber, token };
}

/** Open a socket, resolving with the error message if the handshake is refused. */
export function openSocket(
    baseUrl: string,
    token?: string,
): Promise<{ socket: Socket; error?: string }> {
    return new Promise((resolve) => {
        const socket = connectClient(baseUrl, {
            auth: token ? { token } : {},
            transports: ['websocket'],
            reconnection: false,
        });
        socket.on('connect', () => resolve({ socket }));
        socket.on('connect_error', (error) => resolve({ socket, error: error.message }));
    });
}

/** Resolve with the first payload for `event`, or null after `ms`. */
export function waitFor<T = any>(socket: Socket, event: string, ms = 3000): Promise<T | null> {
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            socket.off(event, handler);
            resolve(null);
        }, ms);
        const handler = (payload: T) => {
            clearTimeout(timer);
            socket.off(event, handler);
            resolve(payload);
        };
        socket.on(event, handler);
    });
}

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Collect every payload for `event` over `ms`. */
export function collect<T = any>(socket: Socket, event: string, ms = 500): Promise<T[]> {
    const seen: T[] = [];
    const handler = (payload: T) => seen.push(payload);
    socket.on(event, handler);
    return new Promise((resolve) =>
        setTimeout(() => {
            socket.off(event, handler);
            resolve(seen);
        }, ms),
    );
}

/** Emit with an acknowledgement, timing out rather than hanging the suite. */
export function emitWithAck<T = any>(socket: Socket, event: string, payload: unknown, ms = 5000): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no ack for ${event}`)), ms);
        socket.emit(event, payload, (result: T) => {
            clearTimeout(timer);
            resolve(result);
        });
    });
}

/* ------------------------------------------------------------------------ */
/* Live-class fixtures (Phase 2+)                                           */
/* ------------------------------------------------------------------------ */

export interface LiveClass {
    host: TestUser & { matricNumber: string };
    student: TestUser & { matricNumber: string };
    cls: { id: string; joinCode: string };
    sessionId: string;
}

/** Host + one student in a class. `start: false` leaves it as a waiting lobby. */
export async function createLiveClass(api: ReturnType<typeof apiClient>, options: { start?: boolean } = {}): Promise<LiveClass> {
    const host = await registerUser(api, { fullName: 'Dr Host' });
    const student = await registerUser(api, { fullName: 'Stu Dent' });
    const created = await api('/api/classes', { method: 'POST', token: host.token, body: { title: 'Algorithms', courseCode: 'CSC 301' } });
    const cls = created.body.data.class;
    await api(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token: student.token });
    const opened =
        options.start === false
            ? await api(`/api/classes/${cls.id}/lobby`, { method: 'POST', token: student.token })
            : await api(`/api/classes/${cls.id}/sessions`, { method: 'POST', token: host.token });
    return { host, student, cls, sessionId: opened.body.data.session.id };
}

/** Another student who has joined the class. */
export async function addStudent(api: ReturnType<typeof apiClient>, live: LiveClass, fullName = 'Another Student') {
    const user = await registerUser(api, { fullName });
    await api(`/api/classes/${live.cls.joinCode}/join`, { method: 'POST', token: user.token });
    return user;
}

/** Connect and join the session; throws if either fails. */
export async function joinRoom(baseUrl: string, token: string, sessionId: string, track?: Socket[]) {
    const { socket, error } = await openSocket(baseUrl, token);
    if (error) throw new Error(error);
    track?.push(socket);
    const result = await emitWithAck(socket, 'session:join', { sessionId });
    if (!result.ok) throw new Error(`join failed: ${result.code}`);
    return { socket, state: result.state };
}
