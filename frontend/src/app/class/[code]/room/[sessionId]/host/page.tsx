'use client';

import { useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AppFooter } from '@/components/AppFooter';
import { AppHeader } from '@/components/AppHeader';
import { RequireAuth } from '@/components/RequireAuth';
import { StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PeoplePanel } from '@/components/room/PeoplePanel';
import { AttendancePanel, HandsPanel, HostSettings } from '@/components/room/StaffPanels';
import { useClassRoom } from '@/hooks/useClassRoom';
import { useResource } from '@/hooks/useResource';
import { apiGet, apiRequest, isStaff, type ClassView } from '@/lib/api';

const PANEL_HEIGHT = 400;

export default function HostControlsPage() {
  const { code, sessionId } = useParams<{ code: string; sessionId: string }>();
  return (
    <RequireAuth>
      {({ token }) => (
        <div className="flex min-h-screen flex-col bg-white text-neutral-950">
          <AppHeader backHref={`/class/${code}/room/${sessionId}`} />
          <div className="flex-1">
            <HostConsole code={code} sessionId={sessionId} token={token} />
          </div>
          <AppFooter />
        </div>
      )}
    </RequireAuth>
  );
}

function HostConsole({ code, sessionId, token }: { code: string; sessionId: string; token: string }) {
  const router = useRouter();
  const room = useClassRoom(sessionId, token);
  const { data: info } = useResource(`session:${sessionId}`, () => apiGet<{ class: ClassView }>(`/api/sessions/${sessionId}`, token));
  const [busy, setBusy] = useState(false);

  const cls = info?.class ?? null;
  const staff = isStaff(room.you?.role ?? cls?.role);
  const raised = useMemo(() => new Set(room.hands.map((h) => h.userId)), [room.hands]);
  const speaking = useMemo(() => new Set(room.tracks.filter((t) => t.kind === 'audio').map((t) => t.userId)), [room.tracks]);

  if (room.phase.kind === 'error') {
    return (
      <main className="mx-auto max-w-md px-6 py-20 text-center">
        <p className="text-base font-medium text-neutral-900">{room.phase.message}</p>
        <Button className="mt-6" variant="outline" onClick={() => router.push(`/class/${code}/room/${sessionId}`)}>
          Return to live class
        </Button>
      </main>
    );
  }

  if (room.phase.kind === 'connecting' || !room.session || !room.you) {
    return <main className="px-6 py-24 text-center text-sm text-neutral-500">Loading host controls…</main>;
  }

  if (!staff) {
    return (
      <main className="mx-auto max-w-md px-6 py-20 text-center">
        <p className="text-base font-medium text-neutral-900">Only hosts and co-hosts can access Host Controls.</p>
        <Button className="mt-6" variant="outline" onClick={() => router.push(`/class/${code}/room/${sessionId}`)}>
          Return to live class
        </Button>
      </main>
    );
  }

  const { session, you, actions } = room;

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

  const end = () => {
    if (!window.confirm('End the class for everyone? Attendance stops counting now.')) return;
    void act(async () => {
      await apiRequest(`/api/sessions/${session.id}/end`, { method: 'POST', token });
      router.push(`/class/${code}`);
    });
  };

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-100 pb-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-neutral-400">Host Controls</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-950">{cls?.title ?? 'Live Class'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={session.status} locked={session.locked} />
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void act(() => actions.setLocked(!session.locked))}
          >
            {session.locked ? 'Unlock room' : 'Lock room'}
          </Button>
          {you.role === 'host' && (
            <Button size="sm" variant="destructive" disabled={busy} onClick={end}>
              End class
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">Room Permissions</CardTitle>
            <CardDescription>Control what students are allowed to do in this session.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <HostSettings permissions={session.permissions} onChange={actions.setRoomPermissions} />
          </CardContent>
        </Card>

        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">Raised Hands ({room.hands.length})</CardTitle>
            <CardDescription>Grant speaking access or lower hands.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <HandsPanel
              hands={room.hands}
              onAllowSpeak={(userId) => actions.grant(userId, { audio: 'allow' })}
              onLower={(userId) => actions.lowerHand(userId)}
            />
          </CardContent>
        </Card>

        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">Participants ({room.count})</CardTitle>
            <CardDescription>Manage individual permissions, mute, or remove attendees.</CardDescription>
          </CardHeader>
          <CardContent className="p-0" style={{ height: PANEL_HEIGHT }}>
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
          </CardContent>
        </Card>

        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">Live Attendance</CardTitle>
            <CardDescription>Real-time attendance tracking for this session.</CardDescription>
          </CardHeader>
          <CardContent className="p-0" style={{ height: PANEL_HEIGHT }}>
            <AttendancePanel sessionId={sessionId} token={token} height={PANEL_HEIGHT} />
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
