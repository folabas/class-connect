'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AppFooter } from '@/components/AppFooter';
import type { User } from '@/lib/api';
import { useAuth } from '@/providers/AuthProvider';

/**
 * Renders children only for a signed-in user. Anyone else is sent to /auth and
 * brought back afterwards (preserving query params), so a shared class link or
 * landing CTA still works seamlessly for someone who has not signed in yet.
 */
export function RequireAuth({ children }: { children: (auth: { user: User; token: string }) => React.ReactNode }) {
  const { state } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.status !== 'anonymous') return;
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const fullPath = `${pathname}${search}`;
    router.replace(`/auth?next=${encodeURIComponent(fullPath)}`);
  }, [state.status, router, pathname]);

  if (state.status !== 'authenticated') {
    return (
      <div className="flex min-h-screen flex-col bg-white text-neutral-950">
        <main className="flex flex-1 items-center justify-center text-sm text-neutral-500">
          {state.status === 'anonymous' ? 'Redirecting to sign in…' : 'Loading…'}
        </main>
        <AppFooter />
      </div>
    );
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
