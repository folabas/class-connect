'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AppHeader } from '@/components/AppHeader';
import { AppFooter } from '@/components/AppFooter';
import { RequireAuth } from '@/components/RequireAuth';
import { RoleBadge, StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, apiGet, apiRequest, isStaff, type ClassMemberView, type ClassView, type SessionView } from '@/lib/api';
import { useResource } from '@/hooks/useResource';

export default function ClassPage() {
  const { code } = useParams<{ code: string }>();
  return (
    <RequireAuth>
      {({ token, user }) => (
        <div className="flex min-h-screen flex-col bg-white text-neutral-950">
          <AppHeader backHref="/classes" />
          <div className="flex-1">
            <ClassDetail code={code} token={token} myUserId={user.id} />
          </div>
          <AppFooter />
        </div>
      )}
    </RequireAuth>
  );
}

function ClassDetail({ code, token, myUserId }: { code: string; token: string; myUserId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const { data, error: loadError, reload } = useResource(
    `class:${code}`,
    () => apiGet<{ class: ClassView }>(`/api/classes/${encodeURIComponent(code)}`, token),
    { intervalMs: 10_000 },
  );
  const cls = data?.class ?? null;
  const error = loadError
    ? loadError instanceof ApiError && loadError.code === 'CLASS_NOT_FOUND'
      ? 'No class with that code.'
      : loadError.message
    : null;

  async function run<T>(work: () => Promise<T>, failMessage: string): Promise<T | undefined> {
    setBusy(true);
    try {
      return await work();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : failMessage);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16 text-center">
        <p className="text-lg font-medium">{error}</p>
        <Button className="mt-6" variant="outline" onClick={() => router.push('/classes')}>
          Back to your classes
        </Button>
      </main>
    );
  }
  if (!cls) return <main className="px-6 py-16 text-center text-muted-foreground">Loading…</main>;

  const join = () =>
    run(async () => {
      await apiRequest(`/api/classes/${cls.joinCode}/join`, { method: 'POST', token });
      toast.success(`You joined ${cls.title}`);
      reload();
    }, 'Could not join the class.');

  const enter = () =>
    run(async () => {
      const { session } = await apiRequest<{ session: SessionView }>(`/api/classes/${cls.id}/lobby`, { method: 'POST', token });
      router.push(`/class/${cls.joinCode}/room/${session.id}`);
    }, 'Could not enter the class.');

  const start = () =>
    run(async () => {
      const { session } = await apiRequest<{ session: SessionView }>(`/api/classes/${cls.id}/sessions`, { method: 'POST', token });
      router.push(`/class/${cls.joinCode}/room/${session.id}`);
    }, 'Could not start the class.');

  const shareLink = typeof window !== 'undefined' ? `${window.location.origin}/class/${cls.joinCode}` : '';
  const open = cls.openSession;

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{cls.courseCode ?? 'Class'}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{cls.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">Hosted by {cls.hostName ?? 'unknown'}</p>
        </div>
        <div className="flex items-center gap-2">
          {cls.role && <RoleBadge role={cls.role} />}
          {open && <StatusBadge status={open.status} locked={open.locked} />}
        </div>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
          {!cls.role ? (
            <>
              <p className="text-sm">You are not in this class yet.</p>
              <Button onClick={join} disabled={busy}>
                Join class
              </Button>
            </>
          ) : cls.role === 'host' ? (
            <>
              <p className="text-sm text-muted-foreground">
                {open?.status === 'live'
                  ? 'Your class is live.'
                  : open?.status === 'waiting'
                    ? 'Students are waiting in the lobby.'
                    : 'Start the class when you are ready. Students can wait in the lobby before you start.'}
              </p>
              {open?.status === 'live' ? (
                <Button onClick={enter} disabled={busy}>
                  Return to class
                </Button>
              ) : (
                <Button onClick={start} disabled={busy}>
                  Start class
                </Button>
              )}
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {open?.status === 'live'
                  ? 'Class is live now.'
                  : 'The host has not started yet. You can wait in the lobby; your time counts from when you enter.'}
              </p>
              <Button onClick={enter} disabled={busy}>
                {open?.status === 'live' ? 'Enter class' : 'Enter lobby'}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {isStaff(cls.role) && (
        <Card>
          <CardHeader>
            <CardTitle>Invite students</CardTitle>
            <CardDescription>Share the code or link. Anyone with a KLASS account can join.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(cls.joinCode);
                toast.success('Class code copied');
              }}
              title="Click to copy class code"
              className="rounded-md bg-neutral-100 px-3 py-2 font-mono text-lg tracking-widest text-neutral-900 transition-colors hover:bg-neutral-200"
            >
              {cls.joinCode}
            </button>
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(shareLink);
                toast.success('Link copied');
              }}
            >
              Copy link
            </Button>
            <span className="min-w-0 max-w-full truncate text-sm text-muted-foreground">{shareLink}</span>
          </CardContent>
        </Card>
      )}

      {cls.role && <PastSessions classId={cls.id} code={cls.joinCode} token={token} />}

      {cls.role === 'host' && <MembersCard classId={cls.id} token={token} myUserId={myUserId} />}
    </main>
  );
}

function MembersCard({ classId, token, myUserId }: { classId: string; token: string; myUserId: string }) {
  const { data, error, reload } = useResource(`members:${classId}`, () =>
    apiGet<{ members: ClassMemberView[] }>(`/api/classes/${classId}/members`, token),
  );
  const members = data?.members ?? (error ? [] : null);

  async function setRole(userId: string, makeCohost: boolean) {
    try {
      await apiRequest(`/api/classes/${classId}/cohosts/${userId}`, { method: makeCohost ? 'PUT' : 'DELETE', token });
      toast.success(makeCohost ? 'Co-host added' : 'Co-host removed');
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Members {members ? `(${members.length})` : ''}</CardTitle>
        <CardDescription>Co-hosts can run the room with you, but cannot start or end the class.</CardDescription>
      </CardHeader>
      <CardContent>
        {!members ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <ul className="max-h-96 divide-y overflow-y-auto">
            {members.map((m) => (
              <li key={m.userId} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{m.fullName}</p>
                  <p className="text-xs text-muted-foreground">
                    {m.matricNumber} {m.department ? `· ${m.department}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <RoleBadge role={m.role} />
                  {m.userId !== myUserId && m.role !== 'host' && (
                    <Button size="sm" variant="ghost" onClick={() => setRole(m.userId, m.role === 'student')}>
                      {m.role === 'student' ? 'Make co-host' : 'Remove co-host'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function PastSessions({ classId, code, token }: { classId: string; code: string; token: string }) {
  const { data } = useResource(`sessions:${classId}`, () => apiGet<{ sessions: SessionView[] }>(`/api/classes/${classId}/sessions`, token), {
    intervalMs: 30_000,
  });
  const sessions = data?.sessions ?? [];
  if (!sessions.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sessions</CardTitle>
        <CardDescription>Attendance for each class session.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2">
              <div className="text-sm">
                <p className="font-medium">{new Date(s.startedAt ?? s.openedAt).toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Most people at once: {s.peakParticipants}</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={s.status} />
                <Link href={`/class/${code}/sessions/${s.id}`} className="text-sm font-medium underline underline-offset-4">
                  Attendance
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
