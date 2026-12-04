/**
 * Load test: one class with N students against a RUNNING server.
 *
 *   npm run load-test -w backend -- --students 500 --url http://127.0.0.1:5000
 *
 * Uses the same database as that server (reads backend/.env) and deletes
 * everything it created at the end (pass --keep to inspect instead).
 *
 * It measures the realtime and attendance path: join latency for a burst of
 * arrivals, batched participant updates, chat fan-out, drop-and-rejoin, and
 * that attendance adds up. It does NOT load-test audio/video: that traffic goes
 * browser <-> Cloudflare and needs real browsers plus SFU keys (docs/07 7.5).
 */

import 'dotenv/config';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io, type Socket } from 'socket.io-client';

/* ------------------------------- options -------------------------------- */
function arg(name: string, fallback: string): string {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const URL = arg('url', 'http://127.0.0.1:5000');
const STUDENTS = Number(arg('students', '500'));
const CHATTERS = Number(arg('chatters', String(Math.round(STUDENTS * 0.1))));
const CHURN = Number(arg('churn', String(Math.round(STUDENTS * 0.1))));
const ARRIVAL_SPREAD_MS = Number(arg('spread', '5000'));
const KEEP = process.argv.includes('--keep');
const RUN = `load${Date.now()}`;

/* ------------------------------- helpers -------------------------------- */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;

async function api<T = any>(path: string, token: string, method = 'GET', body?: unknown): Promise<T> {
    const res = await fetch(`${URL}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as any;
    if (!res.ok || !json.success) throw new Error(`${method} ${path} -> ${res.status} ${json.code ?? ''} ${json.message ?? ''}`);
    return json.data as T;
}

function connect(token: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
        const s = io(URL, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
        s.once('connect', () => resolve(s));
        s.once('connect_error', reject);
    });
}

function emitAck<T = any>(s: Socket, event: string, payload: unknown, ms = 20_000): Promise<T> {
    return new Promise((resolve, reject) => {
        s.timeout(ms).emit(event, payload, (err: Error | null, res: T) => (err ? reject(err) : resolve(res)));
    });
}

async function inBatches<T>(items: T[], size: number, work: (item: T, i: number) => Promise<void>) {
    for (let i = 0; i < items.length; i += size) {
        await Promise.all(items.slice(i, i + size).map((item, j) => work(item, i + j)));
    }
}

/* --------------------------------- run ---------------------------------- */
async function main() {
    const secret = process.env.JWT_SECRET;
    const mongoUri = process.env.MONGODB_URI;
    if (!secret || !mongoUri) throw new Error('Run from backend/ with a .env containing JWT_SECRET and MONGODB_URI');

    const health = await fetch(`${URL}/api/health`).then((r) => r.json()).catch(() => null);
    if (!health?.success) throw new Error(`No ClassConnect API at ${URL}`);

    console.log(`\nLoad test ${RUN}: ${STUDENTS} students, ${CHATTERS} chatting, ${CHURN} drop-and-rejoin, arrivals over ${ARRIVAL_SPREAD_MS} ms\n`);
    await mongoose.connect(mongoUri);
    const db = mongoose.connection.db!;
    const t0 = Date.now();

    // 1. Accounts: inserted directly (one bcrypt hash, not 501), tokens signed locally.
    const hash = await bcrypt.hash('load-test-password', 12);
    const now = new Date();
    const people = Array.from({ length: STUDENTS + 1 }, (_, i) => ({
        _id: new mongoose.Types.ObjectId(),
        email: `${RUN}-${i}@load.test`,
        password: hash,
        fullName: i === 0 ? 'Load Host' : `Load Student ${i}`,
        matricNumber: `LCU/LT/99/${String(100000 + (Date.now() % 800000) + i).slice(-6)}`,
        department: 'CSC',
        createdAt: now,
        updatedAt: now,
    }));
    await db.collection('users').insertMany(people);
    const token = (p: (typeof people)[number]) => jwt.sign({ userId: p._id.toString(), email: p.email }, secret, { expiresIn: '2h' });
    const host = people[0];
    const students = people.slice(1).map((p) => ({ ...p, token: token(p) }));
    const hostToken = token(host);

    // 2. Class, members, live session (real API calls).
    const { class: cls } = await api('/api/classes', hostToken, 'POST', { title: `Load test ${RUN}`, courseCode: 'LOAD 101' });
    await inBatches(students, 50, async (s) => {
        await api(`/api/classes/${cls.joinCode}/join`, s.token, 'POST');
    });
    const { session } = await api(`/api/classes/${cls.id}/sessions`, hostToken, 'POST');
    const sessionId = session.id as string;
    console.log(`Setup: ${students.length + 1} accounts, class ${cls.joinCode}, session live (${Date.now() - t0} ms)`);

    // 3. Host in the room, counting what it receives.
    const hostSocket = await connect(hostToken);
    let deltaMessages = 0;
    let lastCount = 0;
    let chatSeen = 0;
    hostSocket.on('participants:delta', (d: any) => {
        deltaMessages += 1;
        lastCount = d.count;
    });
    hostSocket.on('chat:message', () => (chatSeen += 1));
    await emitAck(hostSocket, 'session:join', { sessionId });

    // 4. Burst of arrivals.
    const sockets = new Map<number, Socket>();
    const latencies: number[] = [];
    const failures: string[] = [];
    const tJoin = Date.now();
    await Promise.all(
        students.map(async (s, i) => {
            await sleep(Math.random() * ARRIVAL_SPREAD_MS);
            const started = Date.now();
            try {
                const sock = await connect(s.token);
                const res = await emitAck(sock, 'session:join', { sessionId });
                if (!res.ok) throw new Error(res.code);
                latencies.push(Date.now() - started);
                sockets.set(i, sock);
            } catch (e) {
                failures.push((e as Error).message);
            }
        }),
    );
    await sleep(2500); // let the last batched delta flush
    const joinWall = Date.now() - tJoin;
    latencies.sort((a, b) => a - b);

    // 5. Chat: each chatter sends one message, spread over 5 s.
    const chatters = students.slice(0, CHATTERS);
    const chatBefore = chatSeen;
    let chatFailures = 0;
    await Promise.all(
        chatters.map(async (_s, i) => {
            await sleep(Math.random() * 5000);
            const res = await emitAck(sockets.get(i)!, 'chat:send', { sessionId, text: `Load message ${i}` }).catch(() => ({ ok: false }));
            if (!res.ok) chatFailures += 1;
        }),
    );
    await sleep(1500);
    const chatDelivered = chatSeen - chatBefore;

    // 6. Drop and rejoin (e.g. a flaky campus Wi-Fi access point).
    const churners = students.slice(STUDENTS - CHURN).map((s, k) => ({ s, i: STUDENTS - CHURN + k }));
    for (const { i } of churners) sockets.get(i)?.disconnect();
    await sleep(2500);
    const countDuringDrop = lastCount;
    let rejoinFailures = 0;
    await Promise.all(
        churners.map(async ({ s, i }) => {
            try {
                const sock = await connect(s.token);
                const res = await emitAck(sock, 'session:join', { sessionId });
                if (!res.ok) throw new Error(res.code);
                sockets.set(i, sock);
            } catch {
                rejoinFailures += 1;
            }
        }),
    );
    await sleep(2500);
    const countAfterRejoin = lastCount;

    // 7. Attendance while live.
    const report = await api(`/api/sessions/${sessionId}/attendance`, hostToken);
    const rows: any[] = report.rows;
    const churnIds = new Set(churners.map(({ s }) => s._id.toString()));
    const churnedRejoinCounts = rows.filter((r) => churnIds.has(r.userId)).map((r) => r.joinCount);

    // 8. End the class; everyone should hear it.
    let endedHeard = 0;
    for (const sock of sockets.values()) sock.once('session:ended', () => (endedHeard += 1));
    const tEnd = Date.now();
    await api(`/api/sessions/${sessionId}/end`, hostToken, 'POST');
    await sleep(3000);
    const openAfterEnd = await db.collection('attendancerecords').countDocuments({ sessionId: new mongoose.Types.ObjectId(sessionId), openSince: { $ne: null } });

    /* ------------------------------ report ------------------------------- */
    const ok = (cond: boolean) => (cond ? 'PASS' : 'FAIL');
    const checks = [
        [`All ${STUDENTS} students joined`, failures.length === 0, `${STUDENTS - failures.length}/${STUDENTS}${failures.length ? ` (errors: ${[...new Set(failures)].join(', ')})` : ''}`],
        ['Host saw everyone (count)', lastCount >= 0 && countAfterRejoin === STUDENTS + 1, `${countAfterRejoin} (expected ${STUDENTS + 1})`],
        // Updates flush at most once a second: expect about one per second of arrivals,
        // plus a few for the drop and the rejoin, and always fewer than one per event.
        ['Batched updates, not one per arrival', deltaMessages < STUDENTS + 2 * CHURN && deltaMessages <= Math.ceil(ARRIVAL_SPREAD_MS / 1000) + 8, `${deltaMessages} delta messages for ${STUDENTS} arrivals + ${CHURN * 2} churn events`],
        ['Count dropped while students were away', countDuringDrop === STUDENTS + 1 - CHURN, `${countDuringDrop} (expected ${STUDENTS + 1 - CHURN})`],
        ['Every rejoin succeeded', rejoinFailures === 0, `${CHURN - rejoinFailures}/${CHURN}`],
        ['Chat delivered to host', chatDelivered === CHATTERS - chatFailures && chatFailures === 0, `${chatDelivered}/${CHATTERS} (send failures ${chatFailures})`],
        ['Attendance has a row per person', rows.length === STUDENTS + 1, `${rows.length}`],
        ['Rejoiners kept their time (joinCount 2)', churnedRejoinCounts.every((c) => c === 2), `${churnedRejoinCounts.filter((c) => c === 2).length}/${CHURN}`],
        ['Everyone heard "class ended"', endedHeard === sockets.size, `${endedHeard}/${sockets.size} in ${Date.now() - tEnd - 3000 > 0 ? '<' : ''}3 s`],
        ['No attendance left open after end', openAfterEnd === 0, `${openAfterEnd} open`],
    ] as const;

    console.log('\nJoin latency (connect + join ack):');
    console.log(`  p50 ${percentile(latencies, 50)} ms   p95 ${percentile(latencies, 95)} ms   p99 ${percentile(latencies, 99)} ms   max ${latencies.at(-1) ?? 0} ms`);
    console.log(`  ${STUDENTS} arrivals over ${ARRIVAL_SPREAD_MS} ms; all settled after ${joinWall} ms\n`);
    for (const [name, pass, detail] of checks) console.log(`  ${ok(pass)}  ${name}: ${detail}`);
    const passed = checks.every(([, pass]) => pass);
    console.log(`\n${passed ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);

    /* ------------------------------ cleanup ------------------------------ */
    hostSocket.close();
    for (const sock of sockets.values()) sock.close();
    if (!KEEP) {
        const userIds = people.map((p) => p._id);
        const sid = new mongoose.Types.ObjectId(sessionId);
        const cid = new mongoose.Types.ObjectId(cls.id);
        await Promise.all([
            db.collection('users').deleteMany({ _id: { $in: userIds } }),
            db.collection('classes').deleteOne({ _id: cid }),
            db.collection('classmembers').deleteMany({ classId: cid }),
            db.collection('classsessions').deleteMany({ classId: cid }),
            db.collection('attendancerecords').deleteMany({ sessionId: sid }),
            db.collection('attendancesegments').deleteMany({ sessionId: sid }),
            db.collection('messages').deleteMany({ sessionId: sid }),
        ]);
        console.log('Cleaned up all load-test data.');
    }
    await mongoose.disconnect();
    process.exit(passed ? 0 : 1);
}

main().catch(async (error) => {
    console.error('Load test failed:', error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
});
