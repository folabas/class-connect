/**
 * Phase 3 + 4: media signalling through a fake Cloudflare Realtime SFU.
 *
 * What this proves: the request shapes we send, the permission gate in front
 * of publishing, and force-stop on revocation. What it cannot prove: that
 * Cloudflare accepts real SDP from real browsers. That needs the real keys.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Must run before the app (and config/env.ts) is imported.
vi.hoisted(() => {
    process.env.CLOUDFLARE_SFU_APP_ID = 'test-app-id';
    process.env.CLOUDFLARE_SFU_APP_TOKEN = 'test-app-token';
});

import type { Socket } from 'socket.io-client';
import {
    addStudent,
    apiClient,
    collect,
    connectDatabase,
    createLiveClass,
    disconnectDatabase,
    emitWithAck,
    joinRoom,
    resetDatabase,
    startTestServer,
    wait,
    waitFor,
    type TestServer,
} from './helpers';

/* ------------------------------------------------------------------------ */
/* Fake Cloudflare                                                          */
/* ------------------------------------------------------------------------ */

interface CfCall {
    method: string;
    path: string;
    body: any;
    auth: string | null;
}

const CF_BASE = 'https://rtc.live.cloudflare.com/v1/apps/test-app-id';
const realFetch = globalThis.fetch;
let cfCalls: CfCall[] = [];
let cfSessionCounter = 0;
const connected = new Set<string>();

function fakeCloudflare(url: string, init: RequestInit = {}): Response {
    const path = url.slice(CF_BASE.length);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const headers = new Headers(init.headers);
    cfCalls.push({ method: init.method ?? 'GET', path, body, auth: headers.get('authorization') });
    const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });

    if (path === '/sessions/new') {
        // Like the real API: an empty JSON object is a decoding error.
        if (init.body !== undefined && !body?.sessionDescription) return json({ errorCode: 'decoding_error' }, 400);
        const id = `cf-${(cfSessionCounter += 1)}`;
        if (body?.sessionDescription) connected.add(id);
        const answer = { type: 'answer', sdp: 'v=0\r\nfake-session-answer' };
        return json({ sessionId: id, ...(body?.sessionDescription ? { sessionDescription: answer } : {}) }, 201);
    }
    // Like the real API: no tracks on a session whose PeerConnection never connected.
    const sid = /^\/sessions\/([^/]+)\//.exec(path)?.[1];
    if (sid && !connected.has(sid)) {
        return json({ errorCode: 'session_error', errorDescription: 'Session appears to be disconnected.' }, 410);
    }
    if (/\/tracks\/new$/.test(path)) {
        if (body.sessionDescription) {
            return json({
                sessionDescription: { type: 'answer', sdp: 'v=0\r\nfake-answer' },
                tracks: body.tracks.map((t: any) => ({ mid: t.mid, trackName: t.trackName })),
            });
        }
        return json({
            requiresImmediateRenegotiation: true,
            sessionDescription: { type: 'offer', sdp: 'v=0\r\nfake-offer' },
            tracks: body.tracks.map((t: any, i: number) => ({ mid: String(10 + i), trackName: t.trackName, sessionId: t.sessionId })),
        });
    }
    if (/\/renegotiate$/.test(path)) return json({});
    if (/\/tracks\/close$/.test(path)) return json({ tracks: body.tracks });
    return json({ errorCode: 'not_found', errorDescription: 'unknown path' }, 404);
}

/** An SDP offer with the given m-lines, e.g. [['audio','0'],['video','1']]. */
function offer(sections: [string, string][]) {
    return {
        type: 'offer',
        sdp:
            'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' +
            sections.map(([kind, mid]) => `m=${kind} 9 UDP/TLS/RTP/SAVPF 111\r\nc=IN IP4 0.0.0.0\r\na=mid:${mid}\r\n`).join(''),
    };
}

/* ------------------------------------------------------------------------ */

let server: TestServer;
let api: ReturnType<typeof apiClient>;
const sockets: Socket[] = [];

beforeAll(async () => {
    await connectDatabase();
    server = await startTestServer({ presenceFlushMs: 50 });
    api = apiClient(server.baseUrl);
    vi.spyOn(globalThis, 'fetch').mockImplementation((input: any, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.url;
        return url.startsWith('https://rtc.live.cloudflare.com')
            ? Promise.resolve(fakeCloudflare(url, init))
            : realFetch(input, init);
    });
});

afterAll(async () => {
    await wait(200); // let disconnect bookkeeping finish before the DB closes
    vi.restoreAllMocks();
    await server.close();
    await disconnectDatabase();
});

beforeEach(async () => {
    await resetDatabase();
    cfCalls = [];
    cfSessionCounter = 0; // host gets cf-1, student cf-2 in room()
    connected.clear();
});

afterEach(() => {
    while (sockets.length) sockets.pop()?.close();
});

/** The browser's initial offer: a data channel only. */
const INITIAL_OFFER = { sessionDescription: offer([['application', '0']]) };

const media = (sessionId: string, action: string, token: string, body?: unknown, method = 'POST') =>
    api(`/api/sessions/${sessionId}/media/${action}`, {
        method,
        token,
        body: body ?? (action === 'session' ? INITIAL_OFFER : {}),
    });

async function room() {
    const live = await createLiveClass(api);
    const host = await joinRoom(server.baseUrl, live.host.token, live.sessionId, sockets);
    const student = await joinRoom(server.baseUrl, live.student.token, live.sessionId, sockets);
    await media(live.sessionId, 'session', live.host.token);
    await media(live.sessionId, 'session', live.student.token);
    return { live, hostSocket: host.socket, studentSocket: student.socket, hostState: host.state };
}

describe('host publishes, students subscribe', () => {
    it('reports media enabled and proxies the push with our token and our track names', async () => {
        const { live, studentSocket, hostState } = await room();
        expect(hostState.media).toEqual({ enabled: true, tracks: [] });
        // The session was opened with the browser's initial offer.
        expect(cfCalls.find((c) => c.path === '/sessions/new')?.body.sessionDescription.type).toBe('offer');

        const added = collect(studentSocket, 'media:track-added', 300);
        const push = await media(live.sessionId, 'push', live.host.token, {
            sessionDescription: offer([['audio', '0'], ['video', '1']]),
            tracks: [
                { mid: '0', kind: 'audio' },
                { mid: '1', kind: 'screen' },
            ],
        });

        expect(push.status).toBe(200);
        expect(push.body.data.sessionDescription).toEqual({ type: 'answer', sdp: 'v=0\r\nfake-answer' });
        const names = push.body.data.tracks.map((t: any) => t.trackName);
        expect(names[0]).toMatch(/^audio-/);
        expect(names[1]).toMatch(/^screen-/);

        const call = cfCalls.find((c) => c.path.endsWith('/tracks/new'));
        expect(call?.auth).toBe('Bearer test-app-token');
        expect(call?.body.tracks).toEqual([
            { location: 'local', mid: '0', trackName: names[0] },
            { location: 'local', mid: '1', trackName: names[1] },
        ]);

        const announced = await added;
        expect(announced.map((t) => [t.userId, t.kind])).toEqual([
            [live.host.userId, 'audio'],
            [live.host.userId, 'screen'],
        ]);
        expect(announced[0]).not.toHaveProperty('cfSessionId'); // internal ids stay internal
    });

    it('lets a student pull the host\'s tracks and answer Cloudflare\'s offer', async () => {
        const { live } = await room();
        const push = await media(live.sessionId, 'push', live.host.token, {
            sessionDescription: offer([['audio', '0']]),
            tracks: [{ mid: '0', kind: 'audio' }],
        });
        const trackName = push.body.data.tracks[0].trackName;

        const pull = await media(live.sessionId, 'pull', live.student.token, { tracks: [{ trackName }] });
        expect(pull.status).toBe(200);
        expect(pull.body.data).toMatchObject({
            requiresImmediateRenegotiation: true,
            sessionDescription: { type: 'offer' },
            tracks: [{ mid: '10', trackName, userId: live.host.userId, kind: 'audio' }],
        });
        const pullCall = cfCalls.filter((c) => c.path.endsWith('/tracks/new')).at(-1);
        expect(pullCall?.body.tracks[0]).toMatchObject({ location: 'remote', trackName, sessionId: 'cf-1' });

        const answer = await media(live.sessionId, 'renegotiate', live.student.token, { sessionDescription: { type: 'answer', sdp: 'v=0\r\nanswer-sdp' } }, 'PUT');
        expect(answer.status).toBe(200);
    });

    it('includes already-published tracks in the state of late joiners', async () => {
        const { live } = await room();
        await media(live.sessionId, 'push', live.host.token, { sessionDescription: offer([['audio', '0']]), tracks: [{ mid: '0', kind: 'audio' }] });
        const late = await addStudent(api, live, 'Late Comer');
        const joined = await joinRoom(server.baseUrl, late.token, live.sessionId, sockets);
        expect(joined.state.media.tracks).toEqual([expect.objectContaining({ userId: live.host.userId, kind: 'audio' })]);
    });
});

describe('the permission gate', () => {
    it('refuses a student\'s microphone by default, before anything reaches Cloudflare', async () => {
        const { live } = await room();
        cfCalls = [];
        const push = await media(live.sessionId, 'push', live.student.token, {
            sessionDescription: offer([['audio', '0']]),
            tracks: [{ mid: '0', kind: 'audio' }],
        });

        expect(push.status).toBe(403);
        expect(push.body.code).toBe('MEDIA_NOT_PERMITTED');
        expect(cfCalls.filter((c) => c.path.endsWith('/tracks/new'))).toHaveLength(0);
    });

    it('catches a camera track labelled as audio', async () => {
        const { live, hostSocket } = await room();
        await emitWithAck(hostSocket, 'perm:grant', { sessionId: live.sessionId, userId: live.student.userId, audio: 'allow' });

        const push = await media(live.sessionId, 'push', live.student.token, {
            sessionDescription: offer([['video', '0']]),
            tracks: [{ mid: '0', kind: 'audio' }],
        });
        expect(push.status).toBe(400);
        expect(push.body.code).toBe('VALIDATION_ERROR');
    });

    it('requires being in the room and the class being live', async () => {
        const outsiderClass = await createLiveClass(api, { start: false });
        await joinRoom(server.baseUrl, outsiderClass.host.token, outsiderClass.sessionId, sockets);
        const notLive = await media(outsiderClass.sessionId, 'push', outsiderClass.host.token, {
            sessionDescription: offer([['audio', '0']]),
            tracks: [{ mid: '0', kind: 'audio' }],
        });
        expect(notLive.status).toBe(409);

        const { live } = await room();
        const other = await addStudent(api, live);
        const notPresent = await media(live.sessionId, 'session', other.token);
        expect(notPresent.status).toBe(403);
        expect(notPresent.body.code).toBe('NOT_IN_SESSION');
    });
});

describe('revocation stops media at the SFU', () => {
    async function studentSpeaking() {
        const ctx = await room();
        await emitWithAck(ctx.hostSocket, 'perm:grant', { sessionId: ctx.live.sessionId, userId: ctx.live.student.userId, audio: 'allow' });
        const push = await media(ctx.live.sessionId, 'push', ctx.live.student.token, {
            sessionDescription: offer([['audio', '3']]),
            tracks: [{ mid: '3', kind: 'audio' }],
        });
        expect(push.status).toBe(200);
        return { ...ctx, trackName: push.body.data.tracks[0].trackName as string };
    }

    it('removing "allow to speak" force-closes the track and tells everyone', async () => {
        const { live, hostSocket, studentSocket, trackName } = await studentSpeaking();
        cfCalls = [];
        const forceStop = waitFor(studentSocket, 'media:force-stop');
        const removed = waitFor(hostSocket, 'media:track-removed');

        await emitWithAck(hostSocket, 'perm:grant', { sessionId: live.sessionId, userId: live.student.userId, audio: null });

        expect(await forceStop).toMatchObject({ sessionId: live.sessionId, kinds: ['audio'], reason: 'permission' });
        expect(await removed).toEqual({ userId: live.student.userId, kind: 'audio', trackName });
        const close = cfCalls.find((c) => c.path.endsWith('/tracks/close'));
        expect(close?.body).toEqual({ tracks: [{ mid: '3' }], force: true });
        expect(close?.path).toBe('/sessions/cf-2/tracks/close'); // the student's own Cloudflare session
    });

    it('turning a room switch off stops students who relied on it, not staff', async () => {
        const ctx = await room();
        const { live, hostSocket, studentSocket } = ctx;
        await emitWithAck(hostSocket, 'perm:set-room', { sessionId: live.sessionId, patch: { studentAudio: true } });
        await media(live.sessionId, 'push', live.student.token, { sessionDescription: offer([['audio', '0']]), tracks: [{ mid: '0', kind: 'audio' }] });
        await media(live.sessionId, 'push', live.host.token, { sessionDescription: offer([['audio', '0']]), tracks: [{ mid: '0', kind: 'audio' }] });

        const forceStop = waitFor(studentSocket, 'media:force-stop');
        await emitWithAck(hostSocket, 'perm:set-room', { sessionId: live.sessionId, patch: { studentAudio: false } });

        expect(await forceStop).toMatchObject({ kinds: ['audio'] });
        await wait(100);
        const remaining = server.realtime.media.published(live.sessionId);
        expect(remaining.map((t) => t.userId)).toEqual([live.host.userId]);
    });

    it('mute stops the microphone but keeps the permission', async () => {
        const { live, hostSocket, studentSocket } = await studentSpeaking();
        const forceStop = waitFor(studentSocket, 'media:force-stop');

        expect(await emitWithAck(hostSocket, 'participant:mute', { sessionId: live.sessionId, userId: live.student.userId })).toMatchObject({ ok: true, muted: true });
        expect(await forceStop).toMatchObject({ kinds: ['audio'], reason: 'muted' });

        // Still allowed to unmute themselves.
        const again = await media(live.sessionId, 'push', live.student.token, { sessionDescription: offer([['audio', '4']]), tracks: [{ mid: '4', kind: 'audio' }] });
        expect(again.status).toBe(200);
    });

    it('takes a student\'s tracks down when they leave the room', async () => {
        const { live, hostSocket, studentSocket } = await studentSpeaking();
        const removed = waitFor(hostSocket, 'media:track-removed');
        studentSocket.close();
        expect(await removed).toMatchObject({ userId: live.student.userId, kind: 'audio' });
    });

    it('lets a publisher close their own track', async () => {
        const { live, hostSocket } = await studentSpeaking();
        const removed = waitFor(hostSocket, 'media:track-removed');
        const close = await media(live.sessionId, 'close', live.student.token, { mids: ['3'] });
        expect(close.status).toBe(200);
        expect(await removed).toMatchObject({ userId: live.student.userId });
    });
});
