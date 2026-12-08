'use client';

import { useEffect, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  FullScreenIcon,
  Minimize01Icon,
  OrientationLandscapeToPotraitIcon,
  OrientationPotraitToLandscapeIcon,
} from '@hugeicons/core-free-icons';
import { Button } from '@/components/ui/button';
import type { RemoteTrack } from '@/hooks/useClassMedia';
import type { MediaKind, Participant, SessionStatus } from '@/lib/api';
import { VideoTile } from './MediaElements';
import { formatKbps, TIER_LABEL, type NetworkTier } from '@/lib/screenQuality';

export const GALLERY_PAGE_SIZE = 12;

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'portrait') => Promise<void>;
  unlock?: () => void;
};

/**
 * Main view: the screen share (or a host camera) large, other staff cameras
 * small, and, when the host allows student video, a paged gallery that only
 * pulls the cameras on the visible page. Supports Stage Full Screen and Landscape view.
 */
export function Stage({
  status,
  mediaStatus,
  mediaError,
  remote,
  local,
  names,
  staffIds,
  studentVideoCount,
  galleryPage,
  onGalleryPage,
  screenQuality,
}: {
  status: SessionStatus;
  mediaStatus: string;
  mediaError: string | null;
  remote: RemoteTrack[];
  local: Partial<Record<MediaKind, MediaStreamTrack>>;
  names: Map<string, Participant>;
  staffIds: Set<string>;
  studentVideoCount: number;
  galleryPage: number;
  onGalleryPage: (page: number) => void;
  /** Presenter only: adaptive screen-share tier and cap. */
  screenQuality?: { tier: NetworkTier; bitrate: number } | null;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [landscapeMode, setLandscapeMode] = useState(false);

  const nameOf = (userId: string) => names.get(userId)?.fullName ?? 'Someone';

  useEffect(() => {
    const onFsChange = () => {
      const fs = document.fullscreenElement === stageRef.current;
      setIsFullscreen(fs);
      if (!fs) {
        try {
          (window.screen?.orientation as LockableOrientation | undefined)?.unlock?.();
        } catch {
          // Ignore unsupported orientation unlock.
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!landscapeMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLandscapeMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [landscapeMode]);

  const toggleStageFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen errors on restricted browsers.
    }
  };

  const toggleLandscape = async () => {
    const next = !landscapeMode;
    setLandscapeMode(next);

    // If on a device that supports fullscreen + orientation lock, try locking landscape too.
    const orientation = window.screen?.orientation as LockableOrientation | undefined;
    if (next && stageRef.current?.requestFullscreen && orientation?.lock) {
      try {
        if (!document.fullscreenElement) await stageRef.current.requestFullscreen();
        await orientation.lock('landscape');
      } catch {
        // Fallback CSS landscape layout handles portrait devices seamlessly.
      }
    } else if (!next && orientation?.unlock) {
      try {
        orientation.unlock();
      } catch {
        // Ignore.
      }
    }
  };

  if (status === 'waiting') {
    return (
      <Placeholder title="Waiting for the host to start" text="You are in the lobby. Your attendance time is already counting." />
    );
  }
  if (mediaStatus === 'unavailable') {
    return <Placeholder title="Class is live" text="Audio and video are not set up on this server yet. Chat and attendance work as normal." />;
  }

  const screens = remote.filter((t) => t.kind === 'screen');
  const staffCams = remote.filter((t) => t.kind === 'video' && staffIds.has(t.userId));
  const studentCams = remote.filter((t) => t.kind === 'video' && !staffIds.has(t.userId));
  const main = screens[0] ?? staffCams[0];
  const side = [...screens.slice(1), ...staffCams.filter((t) => t !== main)];
  const pages = Math.max(1, Math.ceil(studentVideoCount / GALLERY_PAGE_SIZE));

  return (
    <div className="flex h-full flex-col gap-3">
      {mediaError && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{mediaError}</p>}

      <div
        ref={stageRef}
        className={
          landscapeMode && !isFullscreen
            ? 'fixed inset-0 z-50 flex items-center justify-center bg-black'
            : `group relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden border border-neutral-200 bg-neutral-100/70 ${isFullscreen ? 'rounded-none border-0 bg-black' : 'rounded-xl'}`
        }
      >
        <div
          className={
            landscapeMode && !isFullscreen
              ? 'relative flex h-[100dvw] w-[100dvh] rotate-90 items-center justify-center bg-black p-2 sm:h-full sm:w-full sm:rotate-0 sm:p-4'
              : 'relative flex h-full w-full items-center justify-center'
          }
        >
          {local.screen ? (
            <VideoTile
              track={local.screen}
              label={screenQuality ? `You are sharing · ${TIER_LABEL[screenQuality.tier]} · ${formatKbps(screenQuality.bitrate)}` : 'You are sharing your screen'}
              className="h-full w-full"
              allowFullscreen
            />
          ) : main ? (
            <VideoTile
              track={main.track}
              label={`${nameOf(main.userId)}${main.kind === 'screen' ? ' · screen' : ''}`}
              className="h-full w-full"
              allowFullscreen
            />
          ) : (
            <div className="p-6 text-center">
              <p className={`text-lg font-medium ${landscapeMode || isFullscreen ? 'text-white' : 'text-neutral-950'}`}>
                Class is live
              </p>
              <p className={`mt-1 text-sm ${landscapeMode || isFullscreen ? 'text-neutral-300' : 'text-neutral-500'}`}>
                {mediaStatus === 'connecting' ? 'Connecting audio and video…' : 'Nobody is sharing their screen right now.'}
              </p>
            </div>
          )}

          {/* Stage View Controls: Landscape & Full Screen */}
          <div className="absolute left-3 top-3 z-20 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void toggleLandscape()}
              aria-label={landscapeMode ? 'Exit landscape view' : 'Landscape view'}
              title={landscapeMode ? 'Exit landscape view (Esc)' : 'Landscape view'}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-neutral-200/80 bg-white/90 px-3 text-xs font-medium text-neutral-900 shadow-xs backdrop-blur-md transition-colors hover:bg-white"
            >
              <HugeiconsIcon
                icon={landscapeMode ? OrientationLandscapeToPotraitIcon : OrientationPotraitToLandscapeIcon}
                size={15}
              />
              <span className="hidden sm:inline">{landscapeMode ? 'Portrait' : 'Landscape'}</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleStageFullscreen()}
              aria-label={isFullscreen ? 'Exit full screen stage' : 'Full screen stage'}
              title={isFullscreen ? 'Exit full screen' : 'Full screen stage'}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-neutral-200/80 bg-white/90 px-3 text-xs font-medium text-neutral-900 shadow-xs backdrop-blur-md transition-colors hover:bg-white"
            >
              <HugeiconsIcon icon={isFullscreen ? Minimize01Icon : FullScreenIcon} size={15} />
              <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
            </button>
          </div>

          {(side.length > 0 || local.video) && (
            <div className="absolute bottom-3 right-3 z-20 flex flex-wrap justify-end gap-2">
              {side.map((t) => (
                <VideoTile
                  key={t.trackName}
                  track={t.track}
                  label={nameOf(t.userId)}
                  className="h-16 w-24 sm:h-24 sm:w-40"
                  fit="cover"
                  allowFullscreen
                />
              ))}
              {local.video && (
                <VideoTile track={local.video} label="You" mirror className="h-16 w-24 sm:h-24 sm:w-40" fit="cover" />
              )}
            </div>
          )}
        </div>
      </div>

      {studentVideoCount > 0 && (
        <div className="rounded-xl border border-neutral-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-neutral-950">Student cameras ({studentVideoCount})</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={galleryPage === 0} onClick={() => onGalleryPage(galleryPage - 1)}>
                  Previous
                </Button>
                <span className="tabular-nums text-neutral-600">
                  {galleryPage + 1} / {pages}
                </span>
                <Button size="sm" variant="outline" disabled={galleryPage >= pages - 1} onClick={() => onGalleryPage(galleryPage + 1)}>
                  Next
                </Button>
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {studentCams.map((t) => (
              <VideoTile key={t.trackName} track={t.track} label={nameOf(t.userId)} className="aspect-video" fit="cover" allowFullscreen />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Placeholder({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center rounded-xl border border-neutral-200 bg-neutral-100/60 p-6 text-center">
      <div>
        <p className="text-lg font-medium text-neutral-950">{title}</p>
        <p className="mt-1 text-sm text-neutral-500">{text}</p>
      </div>
    </div>
  );
}
