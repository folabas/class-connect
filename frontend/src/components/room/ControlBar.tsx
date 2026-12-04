'use client';

import { Hand, Mic, MicOff, MonitorUp, MonitorX, Video, VideoOff, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EffectivePermissions, MediaKind } from '@/lib/api';

/** Mic / camera / screen toggles, raise hand, and the audio-unlock prompt. */
export function ControlBar({
  canMedia,
  permissions,
  local,
  busy,
  onToggle,
  isStudent,
  handRaised,
  onHand,
  audioBlocked,
  onUnlockAudio,
}: {
  canMedia: boolean;
  permissions: EffectivePermissions;
  local: Partial<Record<MediaKind, MediaStreamTrack>>;
  busy: Partial<Record<MediaKind, boolean>>;
  onToggle: (kind: MediaKind) => void;
  isStudent: boolean;
  handRaised: boolean;
  onHand: () => void;
  audioBlocked: boolean;
  onUnlockAudio: () => void;
}) {
  const toggle = (kind: MediaKind, on: React.ReactNode, off: React.ReactNode, label: string) => {
    const active = Boolean(local[kind]);
    const allowed = permissions[kind];
    return (
      <Button
        variant={active ? 'default' : 'outline'}
        size="sm"
        disabled={!canMedia || busy[kind] || (!allowed && !active)}
        onClick={() => onToggle(kind)}
        title={allowed ? undefined : `The host has not allowed ${label}`}
        aria-pressed={active}
      >
        {active ? on : off}
        <span className="hidden sm:inline">{active ? `Stop ${label}` : allowed ? `Start ${label}` : `${label} off`}</span>
      </Button>
    );
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-2 border-t px-4 py-3">
      {audioBlocked && (
        <Button size="sm" onClick={onUnlockAudio}>
          <Volume2 /> Enable audio
        </Button>
      )}
      {toggle('audio', <Mic />, <MicOff />, 'mic')}
      {toggle('video', <Video />, <VideoOff />, 'camera')}
      {toggle('screen', <MonitorX />, <MonitorUp />, 'screen share')}
      {isStudent && (
        <Button size="sm" variant={handRaised ? 'default' : 'outline'} onClick={onHand} aria-pressed={handRaised}>
          <Hand /> {handRaised ? 'Lower hand' : 'Raise hand'}
        </Button>
      )}
    </div>
  );
}
