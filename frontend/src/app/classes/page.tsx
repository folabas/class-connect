'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AppHeader } from '@/components/AppHeader';
import { RequireAuth } from '@/components/RequireAuth';
import { RoleBadge, StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiGet, apiRequest, type ClassView } from '@/lib/api';
import { useResource } from '@/hooks/useResource';

export default function ClassesPage() {
  return (
    <RequireAuth>
      {({ token }) => (
        <>
          <AppHeader />
          <Dashboard token={token} />
        </>
      )}
    </RequireAuth>
  );
}

function Dashboard({ token }: { token: string }) {
  const router = useRouter();
  // Live badges change when hosts start/end classes; re-poll while the tab is open.
  const { data, error } = useResource('classes', () => apiGet<{ classes: ClassView[] }>('/api/classes', token), {
    intervalMs: 15_000,
  });
  const classes = data?.classes ?? null;
  const loadError = error?.message ?? null;
  const [creating, setCreating] = useState(false);
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [joinCode, setJoinCode] = useState('');

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setCreating(true);
    setCreateErrors({});
    try {
      const { class: created } = await apiRequest<{ class: ClassView }>('/api/classes', {
        method: 'POST',
        token,
        body: { title: String(form.get('title') ?? ''), courseCode: String(form.get('courseCode') ?? '') },
      });
      toast.success(`Class created. Join code ${created.joinCode}`);
      router.push(`/class/${created.joinCode}`);
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setCreateErrors(error.fields);
      else toast.error(error instanceof Error ? error.message : 'Could not create the class.');
    } finally {
      setCreating(false);
    }
  }

  function onJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = joinCode.toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (code.length !== 6) {
      toast.error('Join codes have 6 characters, e.g. K7QM4P.');
      return;
    }
    router.push(`/class/${code}`);
  }

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-8">
      <section className="flex flex-col gap-4">
        <div className="flex items-end justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Your classes</h1>
        </div>

        {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        {classes === null && !loadError && <p className="text-sm text-muted-foreground">Loading…</p>}
        {classes?.length === 0 && (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            You have no classes yet. Create one below, or join with a code from your lecturer.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {classes?.map((cls) => (
            <Link key={cls.id} href={`/class/${cls.joinCode}`} className="rounded-lg border p-4 transition-colors hover:bg-muted/50">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{cls.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {cls.courseCode ? `${cls.courseCode} · ` : ''}Code {cls.joinCode}
                  </p>
                </div>
                {cls.role && <RoleBadge role={cls.role} />}
              </div>
              {cls.openSession && (
                <div className="mt-3">
                  <StatusBadge status={cls.openSession.status} locked={cls.openSession.locked} />
                </div>
              )}
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Join a class</CardTitle>
            <CardDescription>Enter the 6-character code your lecturer shared.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onJoin} className="flex gap-2">
              <Input
                aria-label="Join code"
                placeholder="K7QM4P"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                autoCapitalize="characters"
                maxLength={8}
                className="font-mono uppercase tracking-widest"
              />
              <Button type="submit">Join</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Create a class</CardTitle>
            <CardDescription>You become its host and get a code to share.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCreate} className="flex flex-col gap-3" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="title">Title</Label>
                <Input id="title" name="title" placeholder="Data Structures" aria-invalid={Boolean(createErrors.title)} />
                {createErrors.title && <p className="text-sm text-destructive">{createErrors.title}</p>}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="courseCode">Course code (optional)</Label>
                <Input id="courseCode" name="courseCode" placeholder="CSC 301" />
              </div>
              <Button type="submit" disabled={creating}>
                {creating ? 'Creating…' : 'Create class'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
