'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { toast } from 'sonner';
import {
  apiGet,
  effectivePermissions,
  type Ack,
  type ChatMessage,
  type ClassRole,
  type FullRoomState,
  type Grant,
  type Participant,
  type ParticipantsDelta,
  type RaisedHand,
  type RoomPermissions,
  type SessionView,
  type TrackView,
} from '@/lib/api';
import { connectSocket, emitAck } from '@/lib/socket';

export type RoomPhase =
  | { kind: 'connecting' }
  | { kind: 'in-room' }
  | { kind: 'ended'; session: SessionView }
  | { kind: 'error'; code: string; message: string };

const ROLE_RANK: Record<ClassRole, number> = { host: 0, cohost: 1, student: 2 };
const MAX_CHAT = 300;

/** Throw an ack's error as an Error with the server's message. */
async function ack<T>(socket: Socket | null, event: string, payload: unknown): Promise<T> {
  if (!socket) throw new Error('Not connected');
  const result = await emitAck<Ack<T>>(socket, event, payload);
  if (!result.ok) {
    const error = new Error(result.message) as Error & { code?: string; retryAfterMs?: number };
    error.code = result.code;
    error.retryAfterMs = (result as { retryAfterMs?: number }).retryAfterMs;
    throw error;
  }
  return result as T;
}

/**
 * Live room state over Socket.IO: joins on connect and on every reconnect, and
 * keeps participants, permissions, chat, raised hands and published media in
 * sync with the server.
 */
export function useClassRoom(sessionId: string, token: string) {
  const socketRef = useRef<Socket | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [phase, setPhase] = useState<RoomPhase>({ kind: 'connecting' });
  const [connected, setConnected] = useState(false);
  /** Increments on every successful (re)join: media re-initialises on it. */
  const [joinEpoch, setJoinEpoch] = useState(0);

  const [session, setSession] = useState<SessionView | null>(null);
  const [you, setYou] = useState<{ userId: string; fullName: string; role: ClassRole } | null>(null);
  const [grant, setGrant] = useState<Grant>({ audio: null, video: null, screen: null });
  const [handRaised, setHandRaised] = useState(false);
  const [participants, setParticipants] = useState<Map<string, Participant>>(new Map());
  const [count, setCount] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreChat, setHasMoreChat] = useState(false);
  const [mediaEnabled, setMediaEnabled] = useState(false);
  const [tracks, setTracks] = useState<TrackView[]>([]);
  const [hands, setHands] = useState<RaisedHand[]>([]);
  const [grants, setGrants] = useState<Record<string, Grant>>({});

  useEffect(() => {
    const s = connectSocket(token);
    socketRef.current = s;

    const showEnded = async () => {
      const { session: ended } = await apiGet<{ session: SessionView }>(`/api/sessions/${sessionId}`, token);
      setPhase({ kind: 'ended', session: ended });
    };

    const join = async () => {
      setSocket(s);
      setConnected(true);
      try {
        const result = await emitAck<Ack<{ state: FullRoomState }>>(s, 'session:join', { sessionId });
        if (!result.ok) {
          if (result.code === 'SESSION_NOT_OPEN') await showEnded();
          else setPhase({ kind: 'error', code: result.code, message: result.message });
          return;
        }
        const { state } = result;
        setSession(state.session);
        setYou({ userId: state.you.userId, fullName: state.you.fullName, role: state.you.role });
        setGrant(state.you.grant);
        setHandRaised(state.you.handRaised);
        setParticipants(new Map(state.participants.map((p) => [p.userId, p])));
        setCount(state.count);
        setMessages(state.chat.messages);
        setHasMoreChat(state.chat.hasMore);
        setMediaEnabled(state.media.enabled);
        setTracks(state.media.tracks);
        setHands(state.staff?.hands ?? []);
        setGrants(state.staff?.grants ?? {});
        setPhase({ kind: 'in-room' });
        setJoinEpoch((n) => n + 1);
      } catch (error) {
        setPhase({ kind: 'error', code: 'NETWORK_ERROR', message: (error as Error).message });
      }
    };

    s.on('connect', join);
    s.on('disconnect', () => setConnected(false));
    s.on('connect_error', (error) => {
      setConnected(false);
      if (/token|Authentication|Account/i.test(error.message)) {
        setPhase({ kind: 'error', code: 'UNAUTHORIZED', message: 'Your sign-in has expired. Please sign in again.' });
      }
    });

    s.on('participants:delta', (delta: ParticipantsDelta) => {
      setParticipants((current) => {
        const next = new Map(current);
        for (const userId of delta.left) next.delete(userId);
        for (const p of delta.joined) next.set(p.userId, p);
        for (const p of delta.updated) next.set(p.userId, p);
        return next;
      });
      setCount(delta.count);
    });

    s.on('session:updated', (patch: Partial<SessionView>) => setSession((c) => (c ? { ...c, ...patch } : c)));
    s.on('session:ended', (ended: SessionView) => setPhase({ kind: 'ended', session: ended }));
    s.on('session:removed', () =>
      setPhase({ kind: 'error', code: 'REMOVED_FROM_SESSION', message: 'The host removed you from this class session.' }),
    );
    s.on('class:role', ({ role }: { role: ClassRole }) => {
      setYou((c) => (c ? { ...c, role } : c));
      toast.info(role === 'cohost' ? 'You are now a co-host.' : role === 'student' ? 'You are no longer a co-host.' : 'Your role changed.');
    });

    s.on('perm:room-updated', ({ permissions }: { permissions: RoomPermissions }) =>
      setSession((c) => (c ? { ...c, permissions } : c)),
    );
    s.on('perm:you', ({ grant: g }: { grant: Grant }) => setGrant(g));
    s.on('perm:grants', ({ userId, grant: g }: { userId: string; grant: Grant }) => setGrants((c) => ({ ...c, [userId]: g })));
    s.on('hand:you', ({ raised }: { raised: boolean }) => setHandRaised(raised));
    s.on('hand:queue', ({ hands: queue }: { hands: RaisedHand[] }) => setHands(queue));

    s.on('chat:message', (message: ChatMessage) =>
      setMessages((c) => (c.some((m) => m.id === message.id) ? c : [...c, message].slice(-MAX_CHAT))),
    );
    s.on('chat:deleted', ({ messageId }: { messageId: string }) =>
      setMessages((c) => c.map((m) => (m.id === messageId ? { ...m, text: null, deleted: true } : m))),
    );

    s.on('media:track-added', (track: TrackView) =>
      setTracks((c) => (c.some((t) => t.trackName === track.trackName) ? c : [...c, track])),
    );
    s.on('media:track-removed', (track: TrackView) => setTracks((c) => c.filter((t) => t.trackName !== track.trackName)));

    return () => {
      s.emit('session:leave', { sessionId });
      s.close();
      socketRef.current = null;
    };
  }, [sessionId, token]);

  const sortedParticipants = useMemo(
    () =>
      [...participants.values()].sort(
        (a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.fullName.localeCompare(b.fullName),
      ),
    [participants],
  );

  const permissions = useMemo(
    () => (you && session ? effectivePermissions(you.role, session.permissions, grant) : null),
    [you, session, grant],
  );

  /* ------------------------------- actions ------------------------------ */
  const emit = useCallback(<T,>(event: string, payload: object) => ack<T>(socketRef.current, event, { sessionId, ...payload }), [sessionId]);

  const actions = useMemo(
    () => ({
      setLocked: (locked: boolean) => emit('session:lock', { locked }),
      sendChat: (text: string) => emit<{ message: ChatMessage }>('chat:send', { text }),
      deleteMessage: (messageId: string) => emit('chat:delete', { messageId }),
      setRoomPermissions: (patch: Partial<RoomPermissions>) => emit('perm:set-room', { patch }),
      grant: (userId: string, patch: Partial<Grant>) => emit('perm:grant', { userId, ...patch }),
      mute: (userId: string) => emit<{ muted: boolean }>('participant:mute', { userId }),
      remove: (userId: string) => emit('participant:remove', { userId }),
      raiseHand: () => emit('hand:raise', {}),
      lowerHand: (userId?: string) => emit('hand:lower', userId ? { userId } : {}),
      loadOlderChat: async () => {
        const oldest = messages[0]?.createdAt;
        if (!oldest) return;
        const page = await apiGet<{ messages: ChatMessage[]; hasMore: boolean }>(
          `/api/sessions/${sessionId}/messages?before=${encodeURIComponent(oldest)}&limit=50`,
          token,
        );
        setMessages((c) => [...page.messages, ...c]);
        setHasMoreChat(page.hasMore);
      },
    }),
    [emit, messages, sessionId, token],
  );

  return {
    phase,
    connected,
    joinEpoch,
    socket,
    session,
    you,
    grant,
    permissions,
    handRaised,
    participants: sortedParticipants,
    count,
    messages,
    hasMoreChat,
    mediaEnabled,
    tracks,
    hands,
    grants,
    actions,
  };
}

export type ClassRoom = ReturnType<typeof useClassRoom>;
