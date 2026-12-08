'use client';

import { useEffect, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { FullScreenIcon, Minimize01Icon } from '@hugeicons/core-free-icons';
import type { RemoteTrack } from '@/hooks/useClassMedia';

/** iPhone Safari cannot make a <div> full screen, only the <video> itself. */
type IOSVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

/**
 * A <video> bound to one MediaStreamTrack. With `allowFullscreen`, a button
 * (and double-click) shows it full screen, with the label kept on top.
 */
export function VideoTile({
  track,
  label,
  muted = true,
  mirror = false,
  className = '',
  fit = 'contain',
  allowFullscreen = false,
}: {
  track: MediaStreamTrack;
  label?: string;
  muted?: boolean;
  mirror?: boolean;
  className?: string;
  fit?: 'contain' | 'cover';
  allowFullscreen?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = new MediaStream([track]);
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [track]);

  // Follow full screen changes made any way (button, Esc key, browser UI).
  useEffect(() => {
    if (!allowFullscreen) return;
    const onChange = () => setIsFullscreen(document.fullscreenElement === boxRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [allowFullscreen]);

  const toggleFullscreen = () => {
    const box = boxRef.current;
    const video = ref.current as IOSVideo | null;
    if (!box || !video) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else if (box.requestFullscreen) {
      void box.requestFullscreen().catch(() => video.webkitEnterFullscreen?.());
    } else {
      video.webkitEnterFullscreen?.();
    }
  };

  return (
    <div
      ref={boxRef}
      className={`group relative overflow-hidden bg-black ${isFullscreen ? '' : 'rounded-lg'} ${className}`}
      onDoubleClick={allowFullscreen ? toggleFullscreen : undefined}
    >
      <video
        ref={ref}
        autoPlay
        playsInline
        muted={muted}
        className={`h-full w-full ${fit === 'cover' && !isFullscreen ? 'object-cover' : 'object-contain'}`}
        style={mirror ? { transform: 'scaleX(-1)' } : undefined}
      />
      {label && <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">{label}</span>}
      {allowFullscreen && (
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
          title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen (or double-click)'}
          className="absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-white opacity-80 transition-opacity hover:opacity-100 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        >
          {isFullscreen ? <HugeiconsIcon icon={Minimize01Icon} size={18} /> : <HugeiconsIcon icon={FullScreenIcon} size={18} />}
        </button>
      )}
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
