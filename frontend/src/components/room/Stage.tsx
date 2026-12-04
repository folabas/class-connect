'use client';

import { Button } from '@/components/ui/button';
import type { RemoteTrack } from '@/hooks/useClassMedia';
import type { MediaKind, Participant, SessionStatus } from '@/lib/api';
import { VideoTile } from './MediaElements';
import { formatKbps, TIER_LABEL, type NetworkTier } from '@/lib/screenQuality';

export const GALLERY_PAGE_SIZE = 12;

/**
 * Main view: the screen share (or a host camera) large, other staff cameras
 * small, and, when the host allows student video, a paged gallery that only
 * pulls the cameras on the visible page.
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
  const nameOf = (userId: string) => names.get(userId)?.fullName ?? 'Someone';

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

      <div className="relative flex min-h-[260px] flex-1 items-center justify-center rounded-xl border bg-muted/40">
        {local.screen ? (
          <VideoTile
            track={local.screen}
            label={screenQuality ? `You are sharing · ${TIER_LABEL[screenQuality.tier]} · ${formatKbps(screenQuality.bitrate)}` : 'You are sharing your screen'}
            className="h-full w-full"
          />
        ) : main ? (
          <VideoTile track={main.track} label={`${nameOf(main.userId)}${main.kind === 'screen' ? ' · screen' : ''}`} className="h-full w-full" allowFullscreen />
        ) : (
          <div className="p-6 text-center">
            <p className="text-lg font-medium">Class is live</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {mediaStatus === 'connecting' ? 'Connecting audio and video…' : 'Nobody is sharing their screen right now.'}
            </p>
          </div>
        )}
        {(side.length > 0 || local.video) && (
          <div className="absolute bottom-3 right-3 flex gap-2">
            {side.map((t) => (
              <VideoTile key={t.trackName} track={t.track} label={nameOf(t.userId)} className="h-24 w-40" fit="cover" allowFullscreen />
            ))}
            {local.video && <VideoTile track={local.video} label="You" mirror className="h-24 w-40" fit="cover" />}
          </div>
        )}
      </div>

      {studentVideoCount > 0 && (
        <div className="rounded-xl border p-3">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium">Student cameras ({studentVideoCount})</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={galleryPage === 0} onClick={() => onGalleryPage(galleryPage - 1)}>
                  Previous
                </Button>
                <span className="tabular-nums">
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
    <div className="flex h-full min-h-[260px] items-center justify-center rounded-xl border bg-muted/40 p-6 text-center">
      <div>
        <p className="text-lg font-medium">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}
