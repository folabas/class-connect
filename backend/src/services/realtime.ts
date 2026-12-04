import type { Application } from 'express';
import type { Server } from 'socket.io';
import { Presence } from './presence';
import { Media } from './media';
import { recordHeartbeats } from './attendance';
import { ClassSession } from '../models/ClassSession';

/* ------------------------------------------------------------------------ */
/* Raised hands                                                             */
/* ------------------------------------------------------------------------ */

export interface RaisedHand {
    userId: string;
    fullName: string;
    raisedAt: string;
}

/** Raised-hand queue per session, oldest first. Live state only. */
export class Hands {
    private readonly sessions = new Map<string, Map<string, RaisedHand>>();

    raise(sessionId: string, userId: string, fullName: string): boolean {
        let queue = this.sessions.get(sessionId);
        if (!queue) {
            queue = new Map();
            this.sessions.set(sessionId, queue);
        }
        if (queue.has(userId)) return false;
        queue.set(userId, { userId, fullName, raisedAt: new Date().toISOString() });
        return true;
    }

    lower(sessionId: string, userId: string): boolean {
        return this.sessions.get(sessionId)?.delete(userId) ?? false;
    }

    isRaised(sessionId: string, userId: string): boolean {
        return this.sessions.get(sessionId)?.has(userId) ?? false;
    }

    list(sessionId: string): RaisedHand[] {
        return [...(this.sessions.get(sessionId)?.values() ?? [])];
    }

    clear(sessionId: string) {
        this.sessions.delete(sessionId);
    }
}

/* ------------------------------------------------------------------------ */
/* Chat rate limiting                                                       */
/* ------------------------------------------------------------------------ */

/**
 * Token bucket per person per session (docs/07: 1 message / 2 s, burst 3), plus
 * the host's slow mode for students. 500 people typing at once must not drown
 * the room or the database.
 */
export class ChatLimiter {
    private readonly buckets = new Map<string, { tokens: number; at: number; lastSent: number }>();

    constructor(
        private readonly burst = 3,
        private readonly refillMs = 2000,
    ) {}

    /** Returns 0 if allowed (and consumes a token), else ms until allowed. */
    take(sessionId: string, userId: string, slowModeSeconds: number, now = Date.now()): number {
        const key = `${sessionId}:${userId}`;
        const bucket = this.buckets.get(key) ?? { tokens: this.burst, at: now, lastSent: 0 };
        bucket.tokens = Math.min(this.burst, bucket.tokens + (now - bucket.at) / this.refillMs);
        bucket.at = now;

        const slowWait = slowModeSeconds > 0 ? bucket.lastSent + slowModeSeconds * 1000 - now : 0;
        if (slowWait > 0) {
            this.buckets.set(key, bucket);
            return slowWait;
        }
        if (bucket.tokens < 1) {
            this.buckets.set(key, bucket);
            return Math.ceil((1 - bucket.tokens) * this.refillMs);
        }
        bucket.tokens -= 1;
        bucket.lastSent = now;
        this.buckets.set(key, bucket);
        return 0;
    }

    forgetSession(sessionId: string) {
        for (const key of this.buckets.keys()) if (key.startsWith(`${sessionId}:`)) this.buckets.delete(key);
    }
}

/* ------------------------------------------------------------------------ */
/* Realtime context                                                         */
/* ------------------------------------------------------------------------ */

/** Everything that needs the live socket server, built once per app instance. */
export interface Realtime {
    io: Server;
    presence: Presence;
    media: Media;
    hands: Hands;
    chatLimiter: ChatLimiter;
    stop(): void;
}

export interface RealtimeOptions {
    presenceFlushMs: number;
    /** How often present users' attendance heartbeats are written. */
    heartbeatMs: number;
}

export function createRealtime(io: Server, options: RealtimeOptions): Realtime {
    const presence = new Presence(io, options.presenceFlushMs, (sessionId, count) => {
        // High-water mark for the session summary. Fire-and-forget: a missed
        // update only understates the peak, never blocks a join.
        void ClassSession.updateOne(
            { _id: sessionId, peakParticipants: { $lt: count } },
            { $set: { peakParticipants: count } },
        ).catch(() => undefined);
    });

    // One write per live session per interval marks everyone present as alive,
    // so a server crash closes their attendance at (about) the right time.
    const heartbeat = setInterval(() => {
        const now = new Date();
        for (const sessionId of presence.activeSessions()) {
            void recordHeartbeats(sessionId, presence.userIds(sessionId), now).catch((error) =>
                console.error('Attendance heartbeat failed:', error),
            );
        }
    }, options.heartbeatMs);
    heartbeat.unref();

    return {
        io,
        presence,
        media: new Media(io),
        hands: new Hands(),
        chatLimiter: new ChatLimiter(),
        stop() {
            presence.stop();
            clearInterval(heartbeat);
        },
    };
}

export function getRealtime(app: Application): Realtime {
    return app.get('realtime') as Realtime;
}
