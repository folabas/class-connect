'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { RequireAuth } from '@/components/RequireAuth';
import { StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChatPanel } from '@/components/room/ChatPanel';
import { ControlBar } from '@/components/room/ControlBar';
import { RemoteAudio } from '@/components/room/MediaElements';
import { PeoplePanel } from '@/components/room/PeoplePanel';
import { GALLERY_PAGE_SIZE, Stage } from '@/components/room/Stage';
import { AttendancePanel, HandsPanel, HostSettings, MyTime } from '@/components/room/StaffPanels';
import { useClassMedia } from '@/hooks/useClassMedia';
import { useClassRoom } from '@/hooks/useClassRoom';
import { useResource } from '@/hooks/useResource';
import { apiGet, apiRequest, formatMinutes, isStaff, type AttendanceReport, type ClassView, type MediaKind, type SessionView } from '@/lib/api';

export default function RoomPage() {
  const { code, sessionId } = useParams<{ code: string; sessionId: string }>();
  return <RequireAuth>{({ token }) => <Room code={code} sessionId={sessionId} token={token} />}</RequireAuth>;
}

type Tab = 'people' | 'chat' | 'hands' | 'settings' | 'attendance';
const PANEL_HEIGHT = 520;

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
  const room = useClassRoom(sessionId, token);
  const { data: info } = useResource(`session:${sessionId}`, () => apiGet<{ class: ClassView }>(`/api/sessions/${sessionId}`, token));
  const cls = info?.class ?? null;

  const [tab, setTab] = useState<Tab>('people');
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

  if (room.phase.kind === 'ended') return <Summary session={room.phase.session} cls={cls} code={code} token={token} />;

  if (room.phase.kind === 'error') {
    return (
      <main className="mx-auto max-w-md px-6 py-24 text-center">
        <p className="text-lg font-medium">{room.phase.message}</p>
        <Button className="mt-6" variant="outline" onClick={() => router.push(`/class/${code}`)}>
          Back to class
        </Button>
      </main>
    );
  }

  if (room.phase.kind === 'connecting' || !room.session || !room.you || !room.permissions) {
    return <main className="flex min-h-screen items-center justify-center text-muted-foreground">Joining class…</main>;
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
  const end = () => {
    if (!window.confirm('End the class for everyone? Attendance stops counting now.')) return;
    void act(() => apiRequest(`/api/sessions/${session.id}/end`, { method: 'POST', token }));
  };
  const toggleMedia = (kind: MediaKind) => void (media.local[kind] ? media.unpublish(kind) : media.publish(kind));

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'people', label: 'People', badge: room.count },
    { id: 'chat', label: 'Chat' },
    ...(staff
      ? ([
          { id: 'hands', label: 'Hands', badge: room.hands.length || undefined },
          { id: 'attendance', label: 'Attendance' },
          { id: 'settings', label: 'Settings' },
        ] as const)
      : []),
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b">
        <div className="mx-auto flex min-h-14 max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Link href={`/class/${code}`} className="truncate font-semibold">
              {cls?.title ?? 'Class'}
            </Link>
            <StatusBadge status={session.status} locked={session.locked} />
            {session.status === 'live' && session.startedAt && (
              <span className="text-sm text-muted-foreground">
                <Elapsed since={session.startedAt} />
              </span>
            )}
            {!staff && <MyTime sessionId={sessionId} token={token} />}
          </div>
          <div className="flex items-center gap-2">
            {!room.connected && <span className="text-sm text-amber-600">Reconnecting…</span>}
            {you.role === 'host' && session.status === 'waiting' && (
              <Button size="sm" onClick={start} disabled={busy}>
                Start class
              </Button>
            )}
            {staff && (
              <Button size="sm" variant="outline" onClick={() => act(() => actions.setLocked(!session.locked))} disabled={busy}>
                {session.locked ? 'Unlock' : 'Lock room'}
              </Button>
            )}
            {you.role === 'host' && (
              <Button size="sm" variant="destructive" onClick={end} disabled={busy}>
                End class
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => router.push(`/class/${code}`)}>
              Leave
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-7xl flex-1 gap-4 p-4 lg:grid-cols-[1fr_340px]">
        <section className="flex min-h-[360px] flex-col rounded-xl border">
          <div className="flex-1 p-3">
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
          {live && (
            <ControlBar
              canMedia={media.status === 'ready'}
              permissions={permissions}
              local={media.local}
              busy={media.busy}
              onToggle={toggleMedia}
              isStudent={you.role === 'student'}
              handRaised={room.handRaised}
              onHand={() => void (room.handRaised ? actions.lowerHand() : actions.raiseHand()).catch((e) => toast.error((e as Error).message))}
              audioBlocked={audioBlocked}
              onUnlockAudio={() => {
                setAudioBlocked(false);
                setUnlockKey((k) => k + 1);
              }}
            />
          )}
          <RemoteAudio tracks={media.remote.filter((t) => t.kind === 'audio')} unlockKey={unlockKey} onBlocked={onAudioBlocked} />
        </section>

        <aside className="flex flex-col rounded-xl border" style={{ minHeight: PANEL_HEIGHT + 48 }}>
          <div role="tablist" className="flex overflow-x-auto border-b">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`flex shrink-0 items-center gap-1.5 px-3 py-3 text-sm ${tab === t.id ? 'border-b-2 border-primary font-medium' : 'text-muted-foreground'}`}
              >
                {t.label}
                {t.badge !== undefined && <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{t.badge}</span>}
              </button>
            ))}
          </div>
          <div className="flex-1" style={{ height: PANEL_HEIGHT }}>
            {tab === 'people' && (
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
                height={PANEL_HEIGHT}
              />
            )}
            {tab === 'chat' && (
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
            {tab === 'hands' && staff && (
              <HandsPanel hands={room.hands} onAllowSpeak={(userId) => actions.grant(userId, { audio: 'allow' })} onLower={(userId) => actions.lowerHand(userId)} />
            )}
            {tab === 'attendance' && staff && <AttendancePanel sessionId={sessionId} token={token} height={PANEL_HEIGHT} />}
            {tab === 'settings' && staff && <HostSettings permissions={session.permissions} onChange={actions.setRoomPermissions} />}
          </div>
        </aside>
      </div>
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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-6 py-12">
      <Card>
        <CardHeader>
          <CardTitle>{cancelled ? 'Class was not started' : 'Class ended'}</CardTitle>
          <CardDescription>{cls?.title ?? 'This session'} is over.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4 py-2">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-sm font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 flex flex-col gap-2">
            {staff && (
              <Link href={`/class/${code}/sessions/${session.id}`} className="inline-flex h-9 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90">
                View attendance
              </Link>
            )}
            <Link href={`/class/${code}`} className="inline-flex h-9 items-center justify-center rounded-md border text-sm font-medium hover:bg-muted">
              Back to class
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
