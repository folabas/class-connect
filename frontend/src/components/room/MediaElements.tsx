'use client';

import { useEffect, useRef } from 'react';
import type { RemoteTrack } from '@/hooks/useClassMedia';

/** A <video> bound to one MediaStreamTrack. */
export function VideoTile({
  track,
  label,
  muted = true,
  mirror = false,
  className = '',
  fit = 'contain',
}: {
  track: MediaStreamTrack;
  label?: string;
  muted?: boolean;
  mirror?: boolean;
  className?: string;
  fit?: 'contain' | 'cover';
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = new MediaStream([track]);
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [track]);

  return (
    <div className={`relative overflow-hidden rounded-lg bg-black ${className}`}>
      <video
        ref={ref}
        autoPlay
        playsInline
        muted={muted}
        className={`h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'}`}
        style={mirror ? { transform: 'scaleX(-1)' } : undefined}
      />
      {label && <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">{label}</span>}
    </div>
  );
}

/**
 * Hidden <audio> elements for every remote microphone. Browsers block
 * autoplay with sound until the user interacts with the page; when that
 * happens `onBlocked` fires and the room shows an "Enable audio" button,
 * whose click bumps `unlockKey` to retry.
 */
export function RemoteAudio({ tracks, unlockKey, onBlocked }: { tracks: RemoteTrack[]; unlockKey: number; onBlocked: () => void }) {
  return (
    <>
      {tracks.map((t) => (
        <AudioSink key={t.trackName} track={t.track} unlockKey={unlockKey} onBlocked={onBlocked} />
      ))}
    </>
  );
}

function AudioSink({ track, unlockKey, onBlocked }: { track: MediaStreamTrack; unlockKey: number; onBlocked: () => void }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.srcObject) el.srcObject = new MediaStream([track]);
    el.play().catch(() => onBlocked());
  }, [track, unlockKey, onBlocked]);
  return <audio ref={ref} autoPlay />;
}
