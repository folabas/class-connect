/**
 * Who is in each live session right now, held in memory.
 *
 * One entry per user per session, with the set of that user's sockets, so a
 * student on a laptop and a phone counts once (docs/05-ATTENDANCE.md R21).
 *
 * Join/leave notifications are batched and flushed at most once per interval.
 * When 500 students arrive at 9:00, sending each arrival to everyone already
 * present is ~125,000 messages; batching collapses that into a handful of
 * deltas. A join and leave inside the same window cancel out.
 *
 * Single-process for now. A multi-instance deployment moves this into Redis
 * (docs/07-COST-AND-SCALING.md).
 */

import type { Server } from 'socket.io';
import type { ClassRole } from '../models/ClassMember';
import { sessionRoom } from './rooms';

export interface Participant {
    userId: string;
    fullName: string;
    role: ClassRole;
    joinedAt: string;
}

interface Entry extends Participant {
    sockets: Set<string>;
}

export interface ParticipantsDelta {
    joined: Participant[];
    left: string[];
    updated: Participant[];
    count: number;
}

/** A user whose last socket left a session. */
export interface Departure {
    sessionId: string;
    userId: string;
}

export class Presence {
    private readonly sessions = new Map<string, Map<string, Entry>>();
    /** socketId -> sessionIds it has joined, for cleanup on disconnect. */
    private readonly socketSessions = new Map<string, Set<string>>();
    private readonly pending = new Map<
        string,
        { joined: Map<string, Participant>; left: Set<string>; updated: Map<string, Participant> }
    >();
    private readonly timer: NodeJS.Timeout;

    constructor(
        private readonly io: Server,
        flushMs: number,
        private readonly onCount?: (sessionId: string, count: number) => void,
    ) {
        this.timer = setInterval(() => this.flush(), flushMs);
        this.timer.unref();
    }

    stop(): void {
        clearInterval(this.timer);
    }

    /** Adds a socket. Returns true when this is the user's first socket here. */
    add(sessionId: string, socketId: string, participant: Omit<Participant, 'joinedAt'>): boolean {
        let members = this.sessions.get(sessionId);
        if (!members) {
            members = new Map();
            this.sessions.set(sessionId, members);
        }

        let sockets = this.socketSessions.get(socketId);
        if (!sockets) {
            sockets = new Set();
            this.socketSessions.set(socketId, sockets);
        }
        sockets.add(sessionId);

        const existing = members.get(participant.userId);
        if (existing) {
            existing.sockets.add(socketId);
            return false;
        }

        const entry: Entry = { ...participant, joinedAt: new Date().toISOString(), sockets: new Set([socketId]) };
        members.set(participant.userId, entry);
        const batch = this.batch(sessionId);
        batch.left.delete(participant.userId);
        batch.joined.set(participant.userId, this.publicView(entry));
        return true;
    }

    /** Removes a socket. Returns the userId when that was their last socket here. */
    remove(sessionId: string, socketId: string): string | null {
        this.socketSessions.get(socketId)?.delete(sessionId);
        const members = this.sessions.get(sessionId);
        if (!members) return null;

        for (const [userId, entry] of members) {
            if (!entry.sockets.delete(socketId)) continue;
            if (entry.sockets.size > 0) return null;
            this.dropEntry(sessionId, members, userId);
            return userId;
        }
        return null;
    }

    /** Removes a disconnected socket everywhere. Returns users who are now gone. */
    removeSocket(socketId: string): Departure[] {
        const sessionIds = this.socketSessions.get(socketId);
        if (!sessionIds) return [];
        const departures: Departure[] = [];
        for (const sessionId of [...sessionIds]) {
            const userId = this.remove(sessionId, socketId);
            if (userId) departures.push({ sessionId, userId });
        }
        this.socketSessions.delete(socketId);
        return departures;
    }

    /** Removes a user from a session outright (removed by host). Returns their sockets. */
    removeUser(sessionId: string, userId: string): string[] {
        const members = this.sessions.get(sessionId);
        const entry = members?.get(userId);
        if (!members || !entry) return [];
        const sockets = [...entry.sockets];
        for (const socketId of sockets) this.socketSessions.get(socketId)?.delete(sessionId);
        this.dropEntry(sessionId, members, userId);
        return sockets;
    }

    setRole(sessionId: string, userId: string, role: Participant['role']): void {
        const entry = this.sessions.get(sessionId)?.get(userId);
        if (!entry) return;
        entry.role = role;
        const batch = this.batch(sessionId);
        // Not yet announced: correct the pending join instead of sending an update.
        if (batch.joined.has(userId)) batch.joined.set(userId, this.publicView(entry));
        else batch.updated.set(userId, this.publicView(entry));
    }

    get(sessionId: string, userId: string): Participant | null {
        const entry = this.sessions.get(sessionId)?.get(userId);
        return entry ? this.publicView(entry) : null;
    }

    list(sessionId: string): Participant[] {
        return [...(this.sessions.get(sessionId)?.values() ?? [])].map((e) => this.publicView(e));
    }

    userIds(sessionId: string): string[] {
        return [...(this.sessions.get(sessionId)?.keys() ?? [])];
    }

    activeSessions(): string[] {
        return [...this.sessions.keys()];
    }

    count(sessionId: string): number {
        return this.sessions.get(sessionId)?.size ?? 0;
    }

    isPresent(sessionId: string, userId: string): boolean {
        return this.sessions.get(sessionId)?.has(userId) ?? false;
    }

    /** Forget a session entirely (it ended). */
    clear(sessionId: string): void {
        const members = this.sessions.get(sessionId);
        for (const entry of members?.values() ?? []) {
            for (const socketId of entry.sockets) this.socketSessions.get(socketId)?.delete(sessionId);
        }
        this.sessions.delete(sessionId);
        this.pending.delete(sessionId);
    }

    /** Send pending deltas. Called on a timer; exposed for tests. */
    flush(): void {
        for (const [sessionId, batch] of this.pending) {
            if (!batch.joined.size && !batch.left.size && !batch.updated.size) continue;
            const count = this.count(sessionId);
            const delta: ParticipantsDelta = {
                joined: [...batch.joined.values()],
                left: [...batch.left],
                updated: [...batch.updated.values()],
                count,
            };
            this.io.to(sessionRoom(sessionId)).emit('participants:delta', delta);
            this.onCount?.(sessionId, count);
        }
        this.pending.clear();
    }

    private dropEntry(sessionId: string, members: Map<string, Entry>, userId: string) {
        members.delete(userId);
        const batch = this.batch(sessionId);
        // Joined and left inside one window: nobody needs to hear about it.
        if (!batch.joined.delete(userId)) batch.left.add(userId);
        batch.updated.delete(userId);
    }

    private batch(sessionId: string) {
        let batch = this.pending.get(sessionId);
        if (!batch) {
            batch = { joined: new Map(), left: new Set(), updated: new Map() };
            this.pending.set(sessionId, batch);
        }
        return batch;
    }

    private publicView(entry: Entry): Participant {
        return { userId: entry.userId, fullName: entry.fullName, role: entry.role, joinedAt: entry.joinedAt };
    }
}
