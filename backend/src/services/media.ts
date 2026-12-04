/**
 * Media for a class session on top of Cloudflare's SFU: who has a Cloudflare
 * session, which tracks are published, and the permission gate in front of
 * publishing (docs/04 section 4.4).
 *
 * The registry is in memory (live state, meaningless after the session) and
 * moves to Redis for multi-instance deployments (docs/07).
 */

import crypto from 'crypto';
import type { Server } from 'socket.io';
import type { MediaKind } from '../models/PermissionGrant';
import { AppError } from '../utils/errors';
import { assertTracksOk, midKinds, sfu, type SessionDescription } from './cloudflareSfu';
import { sessionRoom, userChannel } from './rooms';

export interface PublishedTrack {
    userId: string;
    kind: MediaKind;
    trackName: string;
    mid: string;
    /** Publisher's Cloudflare session id: what subscribers pull from. */
    cfSessionId: string;
}

/** What clients see: enough to subscribe, nothing more. */
export interface TrackView {
    userId: string;
    kind: MediaKind;
    trackName: string;
}

interface Peer {
    cfSessionId: string;
    tracks: Map<string, PublishedTrack>; // by trackName
}

export const trackView = (t: PublishedTrack): TrackView => ({ userId: t.userId, kind: t.kind, trackName: t.trackName });

export class Media {
    private readonly sessions = new Map<string, Map<string, Peer>>();

    constructor(private readonly io: Server) {}

    published(sessionId: string): PublishedTrack[] {
        const peers = this.sessions.get(sessionId);
        return peers ? [...peers.values()].flatMap((p) => [...p.tracks.values()]) : [];
    }

    tracksOf(sessionId: string, userId: string): PublishedTrack[] {
        return [...(this.sessions.get(sessionId)?.get(userId)?.tracks.values() ?? [])];
    }

    peer(sessionId: string, userId: string): Peer | undefined {
        return this.sessions.get(sessionId)?.get(userId);
    }

    /**
     * New RTCPeerConnection for this user (first join, or after a reload).
     *
     * Cloudflare only accepts tracks on a session whose PeerConnection is
     * already connected ("Session appears to be disconnected" otherwise, seen
     * against the live API). So the browser opens the session with an initial
     * offer (a data channel only: no media), applies our returned answer and
     * waits for "connected" before pushing or pulling anything.
     */
    async createPeer(sessionId: string, userId: string, offer: SessionDescription) {
        // A previous connection's tracks are dead: take them down first.
        await this.stopTracks(sessionId, userId, () => true, { notifyUser: false });

        const result = await sfu.newSession(offer);
        if (!result.sessionId) throw new AppError(502, 'SFU_ERROR', 'Media server did not return a session.');

        let peers = this.sessions.get(sessionId);
        if (!peers) {
            peers = new Map();
            this.sessions.set(sessionId, peers);
        }
        peers.set(userId, { cfSessionId: result.sessionId, tracks: new Map() });
        if (!result.sessionDescription) throw new AppError(502, 'SFU_ERROR', 'Media server did not answer the connection offer.');
        return { sessionDescription: result.sessionDescription };
    }

    private requirePeer(sessionId: string, userId: string): Peer {
        const peer = this.peer(sessionId, userId);
        if (!peer) throw new AppError(409, 'SFU_ERROR', 'Connect to media first.');
        return peer;
    }

    /**
     * Publish the caller's tracks. `allowed(kind)` is the permission check; it
     * runs before anything reaches Cloudflare.
     */
    async publish(
        sessionId: string,
        userId: string,
        offer: SessionDescription,
        requested: { mid: string; kind: MediaKind }[],
        allowed: (kind: MediaKind) => boolean,
    ) {
        const peer = this.requirePeer(sessionId, userId);
        if (!requested.length) throw new AppError(400, 'VALIDATION_ERROR', 'No tracks to publish.');

        const sdpKinds = midKinds(offer.sdp);
        for (const { mid, kind } of requested) {
            if (!allowed(kind)) throw new AppError(403, 'MEDIA_NOT_PERMITTED', `You are not allowed to share ${kind === 'audio' ? 'your microphone' : kind === 'video' ? 'your camera' : 'your screen'} right now.`);
            const actual = sdpKinds.get(mid);
            const expected = kind === 'audio' ? 'audio' : 'video';
            if (actual !== expected) {
                throw new AppError(400, 'VALIDATION_ERROR', `Track ${mid} is ${actual ?? 'missing'} in the offer, not ${expected}.`);
            }
        }

        // One track per kind per person: replace rather than stack.
        const kinds = new Set(requested.map((r) => r.kind));
        await this.stopTracks(sessionId, userId, (t) => kinds.has(t.kind), { notifyUser: false });

        // Names are ours, not the client's, so nobody can impersonate a track.
        const named = requested.map((r) => ({ ...r, trackName: `${r.kind}-${crypto.randomUUID()}` }));
        const result = await sfu.addTracks(
            peer.cfSessionId,
            named.map((r) => ({ location: 'local' as const, mid: r.mid, trackName: r.trackName })),
            offer,
        );
        assertTracksOk(result);

        for (const r of named) {
            const track: PublishedTrack = { userId, kind: r.kind, trackName: r.trackName, mid: r.mid, cfSessionId: peer.cfSessionId };
            peer.tracks.set(r.trackName, track);
            this.io.to(sessionRoom(sessionId)).emit('media:track-added', trackView(track));
        }

        return {
            sessionDescription: result.sessionDescription,
            tracks: named.map((r) => ({ mid: r.mid, kind: r.kind, trackName: r.trackName })),
        };
    }

    /** Subscribe the caller to published tracks. Returns Cloudflare's offer to answer. */
    async subscribe(sessionId: string, userId: string, wanted: { trackName: string }[]) {
        const peer = this.requirePeer(sessionId, userId);
        const byName = new Map(this.published(sessionId).map((t) => [t.trackName, t]));
        const tracks = wanted
            .map((w) => byName.get(w.trackName))
            .filter((t): t is PublishedTrack => Boolean(t) && t!.userId !== userId);
        if (!tracks.length) throw new AppError(404, 'NOT_FOUND', 'Those tracks are no longer being shared.');

        const result = await sfu.addTracks(
            peer.cfSessionId,
            tracks.map((t) => ({ location: 'remote' as const, sessionId: t.cfSessionId, trackName: t.trackName })),
        );
        assertTracksOk(result);

        const meta = new Map(tracks.map((t) => [t.trackName, t]));
        return {
            sessionDescription: result.sessionDescription,
            requiresImmediateRenegotiation: Boolean(result.requiresImmediateRenegotiation),
            tracks: (result.tracks ?? []).map((t) => ({
                mid: t.mid,
                trackName: t.trackName,
                userId: meta.get(t.trackName ?? '')?.userId,
                kind: meta.get(t.trackName ?? '')?.kind,
            })),
        };
    }

    async renegotiate(sessionId: string, userId: string, answer: SessionDescription) {
        const peer = this.requirePeer(sessionId, userId);
        await sfu.renegotiate(peer.cfSessionId, answer);
    }

    /** Caller stops tracks on their own connection (their published or pulled mids). */
    async closeOwn(sessionId: string, userId: string, mids: string[]) {
        const peer = this.requirePeer(sessionId, userId);
        if (!mids.length) return;
        await sfu.closeTracks(peer.cfSessionId, mids);
        const set = new Set(mids);
        await this.stopTracks(sessionId, userId, (t) => set.has(t.mid), { notifyUser: false, alreadyClosed: true });
    }

    /**
     * Server-side stop: revocation, mute, removal, leaving. Closes at the SFU
     * (force, so a misbehaving client cannot keep streaming), tells everyone to
     * drop the track, and optionally tells the owner to stop their local device.
     */
    async stopTracks(
        sessionId: string,
        userId: string,
        match: (t: PublishedTrack) => boolean,
        options: { notifyUser: boolean; alreadyClosed?: boolean; reason?: string } = { notifyUser: true },
    ): Promise<PublishedTrack[]> {
        const peer = this.peer(sessionId, userId);
        if (!peer) return [];
        const stopping = [...peer.tracks.values()].filter(match);
        if (!stopping.length) return [];

        for (const t of stopping) peer.tracks.delete(t.trackName);
        if (!options.alreadyClosed) {
            await sfu.closeTracks(peer.cfSessionId, stopping.map((t) => t.mid)).catch((error: unknown) => {
                // The registry and clients are already updated; log and move on.
                console.error('Could not close tracks at the SFU:', (error as Error).message);
            });
        }
        for (const t of stopping) this.io.to(sessionRoom(sessionId)).emit('media:track-removed', trackView(t));
        if (options.notifyUser) {
            this.io.to(userChannel(userId)).emit('media:force-stop', {
                sessionId,
                kinds: [...new Set(stopping.map((t) => t.kind))],
                reason: options.reason ?? 'permission',
            });
        }
        return stopping;
    }

    /** Force-stop the given kinds for a user (revocation / mute). */
    forceStop(sessionId: string, userId: string, kinds: MediaKind[], reason = 'permission') {
        const set = new Set(kinds);
        return this.stopTracks(sessionId, userId, (t) => set.has(t.kind), { notifyUser: true, reason });
    }

    /** User left the room: take their tracks down and forget their peer. */
    async dropUser(sessionId: string, userId: string) {
        await this.stopTracks(sessionId, userId, () => true, { notifyUser: false });
        this.sessions.get(sessionId)?.delete(userId);
    }

    clearSession(sessionId: string) {
        this.sessions.delete(sessionId);
    }
}
