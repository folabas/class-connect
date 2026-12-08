'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AppHeader } from '@/components/AppHeader';
import { AppFooter } from '@/components/AppFooter';
import { RequireAuth } from '@/components/RequireAuth';
import { StatusBadge } from '@/components/RoleBadge';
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
        <div className="flex min-h-screen flex-col bg-white text-neutral-950">
          <AppHeader />
          <div className="flex-1">
            <Dashboard token={token} />
          </div>
          <AppFooter />
        </div>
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
  const [query, setQuery] = useState('');
  const [highlightAction] = useState<'join' | 'create' | null>(() => {
    if (typeof window === 'undefined') return null;
    const action = new URLSearchParams(window.location.search).get('action');
    return action === 'join' || action === 'create' ? action : null;
  });

  const joinInputRef = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (highlightAction === 'join') {
      joinInputRef.current?.focus();
      joinInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (highlightAction === 'create') {
      createInputRef.current?.focus();
      createInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightAction]);

  const filteredClasses = useMemo(() => {
    if (!classes) return null;
    const q = query.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.courseCode?.toLowerCase().includes(q) ?? false) ||
        c.joinCode.toLowerCase().includes(q),
    );
  }, [classes, query]);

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
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">Your classes</h1>
          {(classes?.length ?? 0) >= 3 && (
            <Input
              aria-label="Filter classes"
              placeholder="Search classes…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-9 max-w-xs"
            />
          )}
        </div>

        {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        {classes === null && !loadError && <p className="text-sm text-neutral-500">Loading…</p>}
        {classes?.length === 0 && (
          <p className="rounded-2xl border border-dashed border-neutral-200 bg-neutral-50/50 p-8 text-center text-sm text-neutral-500">
            You have no classes yet. Create one below, or join with a code from your lecturer.
          </p>
        )}
        {filteredClasses && filteredClasses.length === 0 && classes && classes.length > 0 && (
          <p className="rounded-2xl border border-dashed border-neutral-200 p-6 text-center text-sm text-neutral-500">
            No classes match “{query}”.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {filteredClasses?.map((cls) => (
            <Link
              key={cls.id}
              href={`/class/${cls.joinCode}`}
              className="rounded-2xl border border-neutral-200 bg-white p-5 transition-all hover:border-neutral-300 hover:bg-neutral-50/70"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-neutral-950">{cls.title}</p>
                  <p className="mt-0.5 text-sm text-neutral-500">
                    {cls.courseCode ? `${cls.courseCode} · ` : ''}Code{' '}
                    <span className="font-mono text-neutral-700">{cls.joinCode}</span>
                  </p>
                </div>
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
        <Card className={`border-neutral-200 bg-white shadow-xs transition-all ${highlightAction === 'join' ? 'border-neutral-950 ring-1 ring-neutral-950' : ''}`}>
          <CardHeader>
            <CardTitle>Join a class</CardTitle>
            <CardDescription>Enter the 6-character code your lecturer shared.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onJoin} className="flex gap-2">
              <Input
                ref={joinInputRef}
                aria-label="Join code"
                placeholder="K7QM4P"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                autoCapitalize="characters"
                maxLength={8}
                className="font-mono uppercase tracking-widest"
              />
              <Button type="submit" className="rounded-full bg-neutral-950 px-5 text-white hover:bg-neutral-800">
                Join
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className={`border-neutral-200 bg-white shadow-xs transition-all ${highlightAction === 'create' ? 'border-neutral-950 ring-1 ring-neutral-950' : ''}`}>
          <CardHeader>
            <CardTitle>Create a class</CardTitle>
            <CardDescription>You become its host and get a code to share.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCreate} className="flex flex-col gap-3" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="title">Title</Label>
                <Input ref={createInputRef} id="title" name="title" placeholder="Data Structures" aria-invalid={Boolean(createErrors.title)} />
                {createErrors.title && <p className="text-sm text-destructive">{createErrors.title}</p>}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="courseCode">Course code (optional)</Label>
                <Input id="courseCode" name="courseCode" placeholder="CSC 301" />
              </div>
              <Button type="submit" disabled={creating} className="rounded-full bg-neutral-950 text-white hover:bg-neutral-800">
                {creating ? 'Creating…' : 'Create class'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
