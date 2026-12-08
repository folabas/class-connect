'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { HugeiconsIcon } from '@hugeicons/react';
import { Cancel01Icon } from '@hugeicons/core-free-icons';
import { AppFooter } from '@/components/AppFooter';
import { RequireAuth } from '@/components/RequireAuth';
import { StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChatPanel } from '@/components/room/ChatPanel';
import { ControlBar } from '@/components/room/ControlBar';
import { RemoteAudio } from '@/components/room/MediaElements';
import { PeoplePanel } from '@/components/room/PeoplePanel';
import { GALLERY_PAGE_SIZE, Stage } from '@/components/room/Stage';
import { HostControlsSheet } from '@/components/room/HostControlsSheet';
import { MyTime } from '@/components/room/StaffPanels';
import { useClassMedia } from '@/hooks/useClassMedia';
import { useClassRoom } from '@/hooks/useClassRoom';
import { useResource } from '@/hooks/useResource';
import { apiGet, apiRequest, formatMinutes, isStaff, type AttendanceReport, type ClassView, type MediaKind, type SessionView } from '@/lib/api';
import { usePreferences } from '@/lib/preferences';

export default function RoomPage() {
  const { code, sessionId } = useParams<{ code: string; sessionId: string }>();
  return <RequireAuth>{({ token }) => <Room code={code} sessionId={sessionId} token={token} />}</RequireAuth>;
}

type Drawer = 'people' | 'chat' | null;
const DRAWER_HEIGHT = 420;

function formatClock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{formatClock(now - new Date(since).getTime())}</span>;
}

function Room({ code, sessionId, token }: { code: string; sessionId: string; token: string }) {
  const router = useRouter();
  const { prefs } = usePreferences();
  const room = useClassRoom(sessionId, token);
  const { data: info } = useResource(`session:${sessionId}`, () => apiGet<{ class: ClassView }>(`/api/sessions/${sessionId}`, token));
  const cls = info?.class ?? null;

  const [drawer, setDrawer] = useState<Drawer>(null);
  const [hostOpen, setHostOpen] = useState(false);
  const closeHost = useCallback(() => setHostOpen(false), []);
  const [busy, setBusy] = useState(false);
  const [galleryPage, setGalleryPage] = useState(0);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [unlockKey, setUnlockKey] = useState(0);

  const myId = room.you?.userId ?? null;
  const staff = isStaff(room.you?.role);
  const live = room.phase.kind === 'in-room' && room.session?.status === 'live';

  const staffIds = useMemo(() => new Set(room.participants.filter((p) => p.role !== 'student').map((p) => p.userId)), [room.participants]);
  const names = useMemo(() => new Map(room.participants.map((p) => [p.userId, p])), [room.participants]);
  const studentVideo = useMemo(
    () => room.tracks.filter((t) => t.kind === 'video' && !staffIds.has(t.userId) && t.userId !== myId),
    [room.tracks, staffIds, myId],
  );
  const pages = Math.max(1, Math.ceil(studentVideo.length / GALLERY_PAGE_SIZE));
  const page = Math.min(galleryPage, pages - 1);
  const visibleVideoNames = useMemo(
    () => new Set(studentVideo.slice(page * GALLERY_PAGE_SIZE, (page + 1) * GALLERY_PAGE_SIZE).map((t) => t.trackName)),
    [studentVideo, page],
  );
  const speaking = useMemo(() => new Set(room.tracks.filter((t) => t.kind === 'audio').map((t) => t.userId)), [room.tracks]);
  const raised = useMemo(() => new Set(room.hands.map((h) => h.userId)), [room.hands]);

  const media = useClassMedia({
    sessionId,
    token,
    socket: room.socket,
    live,
    enabled: room.mediaEnabled,
    joinEpoch: room.joinEpoch,
    myUserId: myId,
    tracks: room.tracks,
    staffIds,
    visibleVideoNames,
    permissions: room.permissions,
  });
  const onAudioBlocked = useCallback(() => setAudioBlocked(true), []);

  const toggleMedia = useCallback(
    (kind: MediaKind) => void (media.local[kind] ? media.unpublish(kind) : media.publish(kind)),
    [media],
  );

  if (room.phase.kind === 'ended') return <Summary session={room.phase.session} cls={cls} code={code} token={token} />;

  if (room.phase.kind === 'error') {
    return (
      <div className="flex min-h-screen flex-col bg-white text-neutral-950">
        <main className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center px-6 py-24 text-center">
          <p className="text-lg font-medium">{room.phase.message}</p>
          <Button className="mt-6" variant="outline" onClick={() => router.push(`/class/${code}`)}>
            Back to class
          </Button>
        </main>
        <AppFooter />
      </div>
    );
  }

  if (room.phase.kind === 'connecting' || !room.session || !room.you || !room.permissions) {
    return (
      <main className="flex h-dvh w-screen items-center justify-center bg-white text-sm text-neutral-500">
        Joining class…
      </main>
    );
  }

  const { session, you, permissions, actions } = room;

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const start = () => act(() => apiRequest(`/api/classes/${session.classId}/sessions`, { method: 'POST', token }));
  // Host only (the server enforces it). The role change reaches everyone in
  // the room live, and the new co-host gets the host tools without reconnecting.
  const setCohost = (userId: string, makeCohost: boolean) =>
    apiRequest(`/api/classes/${session.classId}/cohosts/${userId}`, { method: makeCohost ? 'PUT' : 'DELETE', token });
  const end = () => {
    if (!window.confirm('End the class for everyone? Attendance stops counting now.')) return;
    void act(() => apiRequest(`/api/sessions/${session.id}/end`, { method: 'POST', token }));
  };

  return (
    <div className="relative flex h-dvh w-screen flex-col overflow-hidden bg-white text-neutral-950">
      {/* Subtle floating top-left status pill */}
      <div className="pointer-events-none fixed left-3 top-3 z-30 flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-2 sm:left-6 sm:top-5">
        <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-full border border-neutral-200 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-md">
          <Link href={`/class/${code}`} className="max-w-[140px] truncate text-sm font-semibold text-neutral-950 sm:max-w-xs">
            {cls?.title ?? 'Class'}
          </Link>
          <StatusBadge status={session.status} locked={session.locked} />
          {prefs.showLiveTimer && session.status === 'live' && session.startedAt && (
            <span className="text-xs text-neutral-500">
              <Elapsed since={session.startedAt} />
            </span>
          )}
          {!staff && <MyTime sessionId={sessionId} token={token} />}
          {!room.connected && <span className="text-xs font-medium text-amber-600">Reconnecting…</span>}
        </div>
      </div>

      {/* Full-viewport stage */}
      <main className="flex-1 overflow-hidden p-2 pt-16 sm:p-4 sm:pt-16">
        <div className="h-full w-full overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50/40 p-2 sm:p-3">
          <Stage
            status={session.status}
            mediaStatus={media.status}
            mediaError={media.error}
            screenQuality={media.screenQuality}
            remote={media.remote}
            local={media.local}
            names={names}
            staffIds={staffIds}
            studentVideoCount={studentVideo.length}
            galleryPage={page}
            onGalleryPage={setGalleryPage}
          />
        </div>
        <RemoteAudio tracks={media.remote.filter((t) => t.kind === 'audio')} unlockKey={unlockKey} onBlocked={onAudioBlocked} />
      </main>

      {/* Floating Drawer for Chat or People */}
      {drawer && (
        <aside className="fixed bottom-24 right-4 z-30 flex w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl sm:right-6">
          <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-neutral-950">
              {drawer === 'people' ? `People (${room.count})` : 'Class Chat'}
            </h2>
            <button
              type="button"
              onClick={() => setDrawer(null)}
              aria-label="Close panel"
              className="rounded-full p-1 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={16} />
            </button>
          </div>
          <div style={{ height: DRAWER_HEIGHT }}>
            {drawer === 'people' ? (
              <PeoplePanel
                participants={room.participants}
                myUserId={you.userId}
                myRole={you.role}
                grants={room.grants}
                raised={raised}
                speaking={speaking}
                onGrant={actions.grant}
                onMute={actions.mute}
                onRemove={actions.remove}
                onSetCohost={you.role === 'host' ? setCohost : undefined}
                height={DRAWER_HEIGHT}
              />
            ) : (
              <ChatPanel
                messages={room.messages}
                hasMore={room.hasMoreChat}
                myUserId={you.userId}
                canChat={permissions.chat}
                status={session.status}
                staff={staff}
                onSend={actions.sendChat}
                onDelete={actions.deleteMessage}
                onLoadOlder={actions.loadOlderChat}
              />
            )}
          </div>
        </aside>
      )}

      {/* Host controls, inside the room: no navigation, so media keeps running */}
      {staff && (
        <HostControlsSheet
          open={hostOpen}
          onClose={closeHost}
          sessionId={sessionId}
          token={token}
          session={session}
          role={you.role}
          myUserId={you.userId}
          participants={room.participants}
          count={room.count}
          hands={room.hands}
          grants={room.grants}
          raised={raised}
          speaking={speaking}
          busy={busy}
          onToggleLock={() => void act(() => actions.setLocked(!session.locked))}
          onEnd={end}
          onSetPermissions={actions.setRoomPermissions}
          onGrant={actions.grant}
          onMute={actions.mute}
          onRemove={actions.remove}
          onSetCohost={you.role === 'host' ? setCohost : undefined}
          onLowerHand={(userId) => actions.lowerHand(userId)}
        />
      )}

      {/* Expandable FAB Control Hub */}
      <ControlBar
        live={live}
        canMedia={media.status === 'ready'}
        permissions={permissions}
        local={media.local}
        busy={media.busy}
        onToggle={toggleMedia}
        isStudent={you.role === 'student'}
        isHost={you.role === 'host'}
        isStaff={staff}
        sessionStatus={session.status}
        locked={session.locked}
        actionBusy={busy}
        onStart={start}
        onToggleLock={() => void act(() => actions.setLocked(!session.locked))}
        onEnd={end}
        onLeave={() => router.push(`/class/${code}`)}
        handRaised={room.handRaised}
        onHand={() => void (room.handRaised ? actions.lowerHand() : actions.raiseHand()).catch((e) => toast.error((e as Error).message))}
        activeDrawer={drawer}
        onToggleDrawer={(target) => {
          setHostOpen(false);
          setDrawer((curr) => (curr === target ? null : target));
        }}
        hostControlsOpen={hostOpen}
        onToggleHostControls={() => {
          setDrawer(null);
          setHostOpen((open) => !open);
        }}
        participantCount={room.count}
        handsCount={staff ? room.hands.length : 0}
        shortcutsEnabled={prefs.keyboardShortcuts}
        audioBlocked={audioBlocked}
        onUnlockAudio={() => {
          setAudioBlocked(false);
          setUnlockKey((k) => k + 1);
        }}
      />
    </div>
  );
}

function Summary({ session, cls, code, token }: { session: SessionView; cls: ClassView | null; code: string; token: string }) {
  const { data } = useResource(`summary:${session.id}`, () => apiGet<AttendanceReport>(`/api/sessions/${session.id}/attendance`, token));
  const cancelled = session.status === 'cancelled';
  const staff = isStaff(cls?.role);
  const length =
    session.startedAt && session.endedAt ? formatMinutes((new Date(session.endedAt).getTime() - new Date(session.startedAt).getTime()) / 1000) : '-';
  const mine = !staff ? data?.rows[0] : undefined;

  const rows: [string, string][] = [
    ['Started', session.startedAt ? new Date(session.startedAt).toLocaleString() : 'Not started'],
    ['Ended', session.endedAt ? new Date(session.endedAt).toLocaleString() : '-'],
    ['Length', length],
    ['Most people at once', String(session.peakParticipants)],
    ...(mine ? ([['Your time in class', `${formatMinutes(mine.totalSeconds)} (${mine.percent.toFixed(0)}%)`]] as [string, string][]) : []),
    ...(staff && data?.summary ? ([['Students who attended', String(data.rows.filter((r) => r.role === 'student').length)]] as [string, string][]) : []),
  ];

  return (
    <div className="flex min-h-screen flex-col bg-white text-neutral-950">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-12">
        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle>{cancelled ? 'Class was not started' : 'Class ended'}</CardTitle>
            <CardDescription>{cls?.title ?? 'This session'} is over.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y divide-neutral-100">
              {rows.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-4 py-2">
                  <dt className="text-sm text-neutral-500">{label}</dt>
                  <dd className="text-sm font-medium text-neutral-950">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-6 flex flex-col gap-2">
              {staff && (
                <Link
                  href={`/class/${code}/sessions/${session.id}`}
                  className="inline-flex h-10 items-center justify-center rounded-full bg-neutral-950 text-sm font-medium text-white hover:bg-neutral-800"
                >
                  View attendance
                </Link>
              )}
              <Link
                href={`/class/${code}`}
                className="inline-flex h-10 items-center justify-center rounded-full border border-neutral-200 text-sm font-medium text-neutral-900 hover:bg-neutral-50"
              >
                Back to class
              </Link>
            </div>
          </CardContent>
        </Card>
      </main>
      <AppFooter />
    </div>
  );
}
