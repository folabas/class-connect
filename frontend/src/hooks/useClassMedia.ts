'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { ApiError, apiGet, apiRequest, type EffectivePermissions, type MediaKind, type TrackView } from '@/lib/api';
import { classifyNetwork, initialTier, sampleFromStats, SCREEN_BITRATE, TierTracker, type NetworkTier } from '@/lib/screenQuality';

/**
 * WebRTC through Cloudflare Realtime SFU, signalled via our backend
 * (docs/02 section 2.3). One RTCPeerConnection per browser:
 *  - publish: add a sendonly transceiver, send our offer, apply the answer
 *  - subscribe: ask for tracks, apply Cloudflare's offer, send our answer
 * All SDP work runs through one queue: overlapping negotiations break WebRTC.
 *
 * Bandwidth (docs/07): screen share is capped at ~1 Mbps and 15 fps, cameras at
 * ~600 kbps, and student cameras are only pulled for the gallery page in view.
 */

export interface RemoteTrack {
  trackName: string;
  userId: string;
  kind: MediaKind;
  track: MediaStreamTrack;
}

interface LocalPublication {
  kind: MediaKind;
  track: MediaStreamTrack;
  transceiver: RTCRtpTransceiver;
  mid: string;
}

type PushResult = { sessionDescription: RTCSessionDescriptionInit; tracks: { mid: string; kind: MediaKind; trackName: string }[] };
type PullResult = {
  sessionDescription?: RTCSessionDescriptionInit;
  requiresImmediateRenegotiation: boolean;
  tracks: { mid?: string; trackName?: string; userId?: string; kind?: MediaKind }[];
};

// Screen share starts at the browser's best guess and then adapts (lib/screenQuality.ts).
const MAX_BITRATE: Partial<Record<MediaKind, number>> = { screen: SCREEN_BITRATE[initialTier()], video: 600_000 };
const QUALITY_CHECK_MS = 5000;

async function setMaxBitrate(sender: RTCRtpSender, bps: number) {
  const params = sender.getParameters();
  params.encodings = params.encodings?.length ? params.encodings : [{}];
  params.encodings[0].maxBitrate = bps;
  await sender.setParameters(params).catch(() => undefined);
}
const KIND_LABEL: Record<MediaKind, string> = { audio: 'microphone', video: 'camera', screen: 'screen share' };

async function captureTrack(kind: MediaKind): Promise<MediaStreamTrack> {
  if (kind === 'screen') {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10, max: 15 } }, audio: false });
    const track = stream.getVideoTracks()[0];
    track.contentHint = 'detail'; // slides and code: favour sharpness over motion
    return track;
  }
  if (kind === 'audio') {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return stream.getAudioTracks()[0];
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } },
  });
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'motion';
  return track;
}

/** Resolves once ICE/DTLS is up; rejects on failure or timeout. */
function waitForConnection(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.connectionState === 'connected') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pc.removeEventListener('connectionstatechange', onChange);
      reject(new Error('timed out connecting to the media server (a firewall may be blocking it)'));
    }, timeoutMs);
    const onChange = () => {
      if (pc.connectionState === 'connected') {
        clearTimeout(timer);
        pc.removeEventListener('connectionstatechange', onChange);
        resolve();
      } else if (pc.connectionState === 'failed') {
        clearTimeout(timer);
        pc.removeEventListener('connectionstatechange', onChange);
        reject(new Error('the media connection failed'));
      }
    };
    pc.addEventListener('connectionstatechange', onChange);
  });
}

export function useClassMedia(options: {
  sessionId: string;
  token: string;
  socket: Socket | null;
  /** Session is live and we are in the room. */
  live: boolean;
  /** Server has SFU credentials. */
  enabled: boolean;
  joinEpoch: number;
  myUserId: string | null;
  tracks: TrackView[];
  /** Users whose cameras are always pulled (host / co-hosts). */
  staffIds: Set<string>;
  /** Student camera tracks currently on the visible gallery page. */
  visibleVideoNames: Set<string>;
  permissions: EffectivePermissions | null;
}) {
  const { sessionId, token, socket, live, enabled, joinEpoch, myUserId, tracks, staffIds, visibleVideoNames, permissions } = options;

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pulledRef = useRef(new Map<string, string>()); // trackName -> mid
  const pendingByMidRef = useRef(new Map<string, { trackName: string; userId: string; kind: MediaKind }>());
  const localsRef = useRef(new Map<MediaKind, LocalPublication>());

  const [connState, setConnState] = useState<'idle' | 'connecting' | 'ready' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pcEpoch, setPcEpoch] = useState(0);
  const [remote, setRemote] = useState<RemoteTrack[]>([]);
  const [local, setLocal] = useState<Partial<Record<MediaKind, MediaStreamTrack>>>({});
  const [busy, setBusy] = useState<Partial<Record<MediaKind, boolean>>>({});
  /** Presenter only: current adaptive screen-share tier and cap. */
  const [screenQuality, setScreenQuality] = useState<{ tier: NetworkTier; bitrate: number } | null>(null);

  const run = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(work, work);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const api = useCallback(
    <T,>(action: string, body: unknown, method = 'POST') =>
      apiRequest<T>(`/api/sessions/${sessionId}/media/${action}`, { method, token, body }),
    [sessionId, token],
  );

  /* ---------------- connect / tear down the peer connection ------------- */
  useEffect(() => {
    if (!live || !enabled || !myUserId) return;
    let cancelled = false;
    const pulled = pulledRef.current;
    const pending = pendingByMidRef.current;
    const locals = localsRef.current;

    const connect = async () => {
      const ice = await apiGet<{ iceServers: RTCIceServer[] }>('/api/webrtc/ice', token);
      if (cancelled) return;
      setConnState('connecting');
      const pc = new RTCPeerConnection({ iceServers: ice.iceServers, bundlePolicy: 'max-bundle' });
      pc.ontrack = (event) => {
        const info = event.transceiver.mid ? pending.get(event.transceiver.mid) : undefined;
        if (!info) return;
        setRemote((current) => [...current.filter((t) => t.trackName !== info.trackName), { ...info, track: event.track }]);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') setError('Media connection failed. Check your network, or reload the page.');
      };
      // Cloudflare only accepts tracks once the PeerConnection is connected, so
      // open it first with an offer that carries a data channel and no media.
      pc.createDataChannel('classconnect');
      await pc.setLocalDescription(await pc.createOffer());
      const opened = await apiRequest<{ sessionDescription: RTCSessionDescriptionInit }>(`/api/sessions/${sessionId}/media/session`, {
        method: 'POST',
        token,
        body: { sessionDescription: { type: 'offer', sdp: pc.localDescription!.sdp } },
      });
      await pc.setRemoteDescription(opened.sessionDescription);
      await waitForConnection(pc, 15_000);
      if (cancelled) {
        pc.close();
        return;
      }
      pcRef.current = pc;
      setError(null);
      setConnState('ready');
      setPcEpoch((n) => n + 1);
    };

    connect().catch((e: unknown) => {
      if (cancelled) return;
      setConnState('error');
      setError(e instanceof ApiError && e.code === 'SFU_UNAVAILABLE' ? e.message : `Could not connect audio/video: ${(e as Error).message}`);
    });

    return () => {
      cancelled = true;
      for (const pub of locals.values()) pub.track.stop();
      locals.clear();
      pulled.clear();
      pending.clear();
      pcRef.current?.close();
      pcRef.current = null;
      setRemote([]);
      setLocal({});
      setConnState('idle');
    };
  }, [live, enabled, joinEpoch, myUserId, sessionId, token]);

  /* ---------------- subscribe to what should be on screen --------------- */
  const desired = useMemo(
    () =>
      tracks.filter(
        (t) =>
          t.userId !== myUserId &&
          (t.kind === 'audio' || t.kind === 'screen' || staffIds.has(t.userId) || visibleVideoNames.has(t.trackName)),
      ),
    [tracks, myUserId, staffIds, visibleVideoNames],
  );
  const desiredNames = useMemo(() => new Set(desired.map((t) => t.trackName)), [desired]);

  useEffect(() => {
    const pc = pcRef.current;
    if (!pc || connState !== 'ready') return;

    const published = new Set(tracks.map((t) => t.trackName));
    const toPull = desired.filter((t) => !pulledRef.current.has(t.trackName));
    const toDrop = [...pulledRef.current.entries()].filter(([name]) => !desiredNames.has(name));

    if (toDrop.length) {
      for (const [name] of toDrop) pulledRef.current.delete(name);
      // Still published but no longer wanted (gallery page changed): stop receiving it.
      const stillLive = toDrop.filter(([name]) => published.has(name)).map(([, mid]) => mid).filter(Boolean);
      if (stillLive.length) void run(() => api('close', { mids: stillLive })).catch(() => undefined);
    }

    if (!toPull.length) return;
    for (const t of toPull) pulledRef.current.set(t.trackName, ''); // claim before the async work

    void run(async () => {
      const result = await api<PullResult>('pull', { tracks: toPull.map((t) => ({ trackName: t.trackName })) });
      for (const t of result.tracks) {
        if (!t.mid || !t.trackName || !t.userId || !t.kind) continue;
        pendingByMidRef.current.set(t.mid, { trackName: t.trackName, userId: t.userId, kind: t.kind });
        pulledRef.current.set(t.trackName, t.mid);
      }
      if (result.requiresImmediateRenegotiation && result.sessionDescription) {
        await pc.setRemoteDescription(result.sessionDescription);
        await pc.setLocalDescription(await pc.createAnswer());
        await api('renegotiate', { sessionDescription: { type: 'answer', sdp: pc.localDescription!.sdp } }, 'PUT');
      }
    }).catch((e: unknown) => {
      for (const t of toPull) pulledRef.current.delete(t.trackName); // retry on the next change
      if (!(e instanceof ApiError && e.status === 404)) console.warn('Could not subscribe:', (e as Error).message);
    });
  }, [tracks, desired, desiredNames, connState, pcEpoch, run, api]);

  /* ---------------- publish / unpublish ---------------------------------- */
  const stopLocal = useCallback(
    async (kind: MediaKind, serverAlreadyClosed: boolean) => {
      const pub = localsRef.current.get(kind);
      if (!pub) return;
      localsRef.current.delete(kind);
      pub.track.onended = null;
      pub.track.stop();
      setLocal((c) => ({ ...c, [kind]: undefined }));
      await pub.transceiver.sender.replaceTrack(null).catch(() => undefined);
      if (!serverAlreadyClosed) await run(() => api('close', { mids: [pub.mid] })).catch(() => undefined);
    },
    [run, api],
  );

  const publish = useCallback(
    async (kind: MediaKind) => {
      const pc = pcRef.current;
      if (!pc) throw new Error('Audio/video is not connected yet.');
      if (localsRef.current.has(kind)) return;
      setBusy((b) => ({ ...b, [kind]: true }));
      let track: MediaStreamTrack | null = null;
      try {
        track = await captureTrack(kind);
        const captured = track;
        await run(async () => {
          const transceiver = pc.addTransceiver(captured, { direction: 'sendonly' });
          await pc.setLocalDescription(await pc.createOffer());
          const mid = transceiver.mid;
          if (!mid) throw new Error('Browser did not assign a media id.');
          try {
            const result = await api<PushResult>('push', {
              sessionDescription: { type: 'offer', sdp: pc.localDescription!.sdp },
              tracks: [{ mid, kind }],
            });
            await pc.setRemoteDescription(result.sessionDescription);
          } catch (e) {
            transceiver.stop();
            throw e;
          }

          const cap = MAX_BITRATE[kind];
          if (cap) await setMaxBitrate(transceiver.sender, cap);
          localsRef.current.set(kind, { kind, track: captured, transceiver, mid });
          // "Stop sharing" from the browser's own bar.
          captured.onended = () => void stopLocal(kind, false);
          setLocal((c) => ({ ...c, [kind]: captured }));
        });
      } catch (e) {
        track?.stop();
        const name = (e as Error).name;
        if (name === 'NotAllowedError') toast.error(`Permission to use your ${KIND_LABEL[kind]} was denied by the browser.`);
        else if (name === 'NotFoundError') toast.error(`No ${KIND_LABEL[kind]} found on this device.`);
        else if (name !== 'AbortError') toast.error((e as Error).message);
      } finally {
        setBusy((b) => ({ ...b, [kind]: false }));
      }
    },
    [run, api, stopLocal],
  );

  const unpublish = useCallback((kind: MediaKind) => stopLocal(kind, false), [stopLocal]);

  /* ---------------- server-side stops ------------------------------------ */
  useEffect(() => {
    if (!socket) return;
    const onForceStop = ({ sessionId: sid, kinds, reason }: { sessionId: string; kinds: MediaKind[]; reason: string }) => {
      if (sid !== sessionId) return;
      for (const kind of kinds) {
        if (!localsRef.current.has(kind)) continue;
        void stopLocal(kind, true);
        toast.info(reason === 'muted' ? 'The host muted your microphone.' : `Your ${KIND_LABEL[kind]} was turned off by the host.`);
      }
    };
    socket.on('media:force-stop', onForceStop);
    return () => {
      socket.off('media:force-stop', onForceStop);
    };
  }, [socket, sessionId, stopLocal]);

  // Permission gone (the server has already stopped it): drop the local device too.
  useEffect(() => {
    if (!permissions) return;
    for (const kind of [...localsRef.current.keys()]) if (!permissions[kind]) void stopLocal(kind, true);
  }, [permissions, stopLocal]);

  /* ---------------- adaptive screen-share quality ----------------------- */
  // While sharing, read WebRTC stats every few seconds and move the screen
  // share between the poor / normal / good caps (lib/screenQuality.ts).
  const sharingScreen = Boolean(local.screen);
  useEffect(() => {
    if (!sharingScreen) return;
    const tracker = new TierTracker(initialTier());
    let applied = -1;
    let stopped = false;

    const check = async () => {
      const pub = localsRef.current.get('screen');
      const pc = pcRef.current;
      if (!pub || !pc || stopped) return;
      // The screen track's id in the stats, so loss is read for this stream only.
      const senderStats = await pub.transceiver.sender.getStats().catch(() => null);
      let senderSsrc: number | undefined;
      senderStats?.forEach((s) => {
        if (s.type === 'outbound-rtp' && typeof s.ssrc === 'number') senderSsrc = s.ssrc;
      });
      const report = await pc.getStats().catch(() => null);
      if (!report || stopped) return;
      const tier = tracker.update(classifyNetwork(sampleFromStats(report, senderSsrc)));
      const bitrate = SCREEN_BITRATE[tier];
      if (bitrate !== applied) {
        applied = bitrate;
        await setMaxBitrate(pub.transceiver.sender, bitrate);
      }
      setScreenQuality({ tier, bitrate });
    };

    void check();
    const timer = setInterval(() => void check(), QUALITY_CHECK_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
      setScreenQuality(null);
    };
  }, [sharingScreen]);

  const status = !enabled ? 'unavailable' : !live ? 'off' : connState;
  // Only what is still wanted; stale entries are replaced if the track is pulled again.
  const remoteSorted = useMemo(
    () => remote.filter((t) => desiredNames.has(t.trackName)).sort((a, b) => a.trackName.localeCompare(b.trackName)),
    [remote, desiredNames],
  );

  return { status, error, remote: remoteSorted, local, busy, publish, unpublish, screenQuality };
}
