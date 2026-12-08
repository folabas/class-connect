'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import {
  CallEnd01Icon,
  Cancel01Icon,
  Comment01Icon,
  ComputerScreenShareIcon,
  HandGripIcon,
  LockIcon,
  LockOpenIcon,
  Logout01Icon,
  Menu01Icon,
  Mic01Icon,
  MicOff01Icon,
  PlayIcon,
  Setting06Icon,
  UserGroupIcon,
  Video01Icon,
  VideoOffIcon,
  VolumeHighIcon,
} from '@hugeicons/core-free-icons';
import type { EffectivePermissions, MediaKind } from '@/lib/api';

interface FabActionProps {
  icon: IconSvgElement;
  label: string;
  active?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  badge?: number;
  onClick?: () => void;
  href?: string;
  /** Open the link in a new tab (keeps the live room, and its media, running here). */
  newTab?: boolean;
}

function FabAction({ icon, label, active, disabled, destructive, badge, onClick, href, newTab }: FabActionProps) {
  const baseClass = `relative inline-flex h-11 w-11 items-center justify-center rounded-full border transition-all ${
    destructive
      ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white'
      : active
        ? 'border-neutral-950 bg-neutral-950 text-white shadow-xs'
        : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-950'
  } ${disabled ? 'pointer-events-none opacity-40' : ''}`;

  const content = (
    <>
      <HugeiconsIcon icon={icon} size={18} />
      {badge !== undefined && badge > 0 && (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-neutral-950 px-1 text-[10px] font-semibold text-white ring-2 ring-white tabular-nums">
          {badge}
        </span>
      )}
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        title={newTab ? `${label} (opens in a new tab)` : label}
        aria-label={newTab ? `${label} (opens in a new tab)` : label}
        className={baseClass}
        {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={baseClass}
    >
      {content}
    </button>
  );
}

/** Expandable Floating Action Button housing all icon-based live room controls. */
export function ControlBar({
  code,
  sessionId,
  live,
  canMedia,
  permissions,
  local,
  busy,
  onToggle,
  isStudent,
  isHost,
  isStaff,
  sessionStatus,
  locked,
  actionBusy,
  onStart,
  onToggleLock,
  onEnd,
  onLeave,
  handRaised,
  onHand,
  activeDrawer,
  onToggleDrawer,
  participantCount,
  handsCount,
  shortcutsEnabled = true,
  audioBlocked,
  onUnlockAudio,
}: {
  code: string;
  sessionId: string;
  live: boolean;
  canMedia: boolean;
  permissions: EffectivePermissions;
  local: Partial<Record<MediaKind, MediaStreamTrack>>;
  busy: Partial<Record<MediaKind, boolean>>;
  onToggle: (kind: MediaKind) => void;
  isStudent: boolean;
  isHost: boolean;
  isStaff: boolean;
  sessionStatus: 'waiting' | 'live' | 'ended' | 'cancelled';
  locked: boolean;
  actionBusy: boolean;
  onStart: () => void;
  onToggleLock: () => void;
  onEnd: () => void;
  onLeave: () => void;
  handRaised: boolean;
  onHand: () => void;
  activeDrawer: 'people' | 'chat' | null;
  onToggleDrawer: (drawer: 'people' | 'chat') => void;
  participantCount: number;
  handsCount: number;
  shortcutsEnabled?: boolean;
  audioBlocked: boolean;
  onUnlockAudio: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  // Keyboard shortcuts: Space to toggle FAB, M for mic, V for camera (ignored inside inputs).
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setExpanded((v) => !v);
      } else if (e.key.toLowerCase() === 'm' && live && canMedia && (permissions.audio || local.audio)) {
        onToggle('audio');
      } else if (e.key.toLowerCase() === 'v' && live && canMedia && (permissions.video || local.video)) {
        onToggle('video');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsEnabled, live, canMedia, permissions.audio, permissions.video, local.audio, local.video, onToggle]);

  return (
    <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
      {expanded && (
        <div
          role="toolbar"
          aria-label="Class controls"
          className="flex max-w-[calc(100vw-2.5rem)] flex-wrap items-center justify-end gap-2 rounded-3xl border border-neutral-200 bg-white/95 p-2.5 shadow-xl backdrop-blur-md transition-all"
        >
          {audioBlocked && (
            <FabAction icon={VolumeHighIcon} label="Enable audio" active onClick={onUnlockAudio} />
          )}

          {live && (
            <>
              <FabAction
                icon={local.audio ? Mic01Icon : MicOff01Icon}
                label={local.audio ? 'Mute mic (M)' : permissions.audio ? 'Start mic (M)' : 'Mic disabled by host'}
                active={Boolean(local.audio)}
                disabled={!canMedia || busy.audio || (!permissions.audio && !local.audio)}
                onClick={() => onToggle('audio')}
              />
              <FabAction
                icon={local.video ? Video01Icon : VideoOffIcon}
                label={local.video ? 'Stop camera (V)' : permissions.video ? 'Start camera (V)' : 'Camera disabled by host'}
                active={Boolean(local.video)}
                disabled={!canMedia || busy.video || (!permissions.video && !local.video)}
                onClick={() => onToggle('video')}
              />
              <FabAction
                icon={ComputerScreenShareIcon}
                label={local.screen ? 'Stop screen share' : permissions.screen ? 'Share screen' : 'Screen share disabled by host'}
                active={Boolean(local.screen)}
                disabled={!canMedia || busy.screen || (!permissions.screen && !local.screen)}
                onClick={() => onToggle('screen')}
              />
            </>
          )}

          {live && isStudent && (
            <FabAction
              icon={HandGripIcon}
              label={handRaised ? 'Lower hand' : 'Raise hand'}
              active={handRaised}
              onClick={onHand}
            />
          )}

          <FabAction
            icon={Comment01Icon}
            label="Chat"
            active={activeDrawer === 'chat'}
            onClick={() => onToggleDrawer('chat')}
          />

          <FabAction
            icon={UserGroupIcon}
            label="People"
            active={activeDrawer === 'people'}
            badge={participantCount}
            onClick={() => onToggleDrawer('people')}
          />

          {isHost && sessionStatus === 'waiting' && (
            <FabAction icon={PlayIcon} label="Start class" active disabled={actionBusy} onClick={onStart} />
          )}

          {isStaff && (
            <>
              <FabAction
                icon={locked ? LockOpenIcon : LockIcon}
                label={locked ? 'Unlock room' : 'Lock room'}
                active={locked}
                disabled={actionBusy}
                onClick={onToggleLock}
              />
              <FabAction
                icon={Setting06Icon}
                label="Host Controls"
                badge={handsCount}
                href={`/class/${code}/room/${sessionId}/host`}
                // Same-tab navigation would leave the live room and stop the
                // host's mic and screen share; a second tab keeps both running.
                newTab
              />
            </>
          )}

          {isHost && (
            <FabAction icon={CallEnd01Icon} label="End class" destructive disabled={actionBusy} onClick={onEnd} />
          )}

          <FabAction icon={Logout01Icon} label="Leave class" onClick={onLeave} />
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={expanded ? 'Collapse controls' : 'Expand controls'}
        title={expanded ? 'Collapse controls (Space)' : 'Controls (Space)'}
        className="relative inline-flex h-14 w-14 items-center justify-center rounded-full bg-neutral-950 text-white shadow-lg transition-transform hover:scale-105 hover:bg-neutral-800 active:scale-95"
      >
        <HugeiconsIcon icon={expanded ? Cancel01Icon : Menu01Icon} size={22} />
        {!expanded && (audioBlocked || handsCount > 0) && (
          <span className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-neutral-400 ring-2 ring-white" />
        )}
      </button>
    </div>
  );
}
