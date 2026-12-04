'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { User } from '@/lib/api';
import { useAuth } from '@/providers/AuthProvider';

/**
 * Renders children only for a signed-in user. Anyone else is sent to /auth and
 * brought back afterwards, so a shared class link still works for someone who
 * has not signed in yet.
 */
export function RequireAuth({ children }: { children: (auth: { user: User; token: string }) => React.ReactNode }) {
  const { state } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.status === 'anonymous') router.replace(`/auth?next=${encodeURIComponent(pathname)}`);
  }, [state.status, router, pathname]);

  if (state.status !== 'authenticated') {
    return <main className="flex min-h-screen items-center justify-center text-muted-foreground">Loading…</main>;
  }
  return <>{children({ user: state.user, token: state.token })}</>;
}

/** Where to go after signing in: a same-site path from ?next=, else the dashboard. */
export function postLoginPath(): string {
  if (typeof window === 'undefined') return '/classes';
  const next = new URLSearchParams(window.location.search).get('next');
  // Same-site paths only: "/x" yes, "//evil.example" and "https://..." no.
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/classes';
}
