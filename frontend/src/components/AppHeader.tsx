'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/providers/AuthProvider';

export function AppHeader() {
  const { state, logout } = useAuth();
  const router = useRouter();

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-6">
        <Link href="/classes" className="font-semibold tracking-tight">
          ClassConnect
        </Link>
        {state.status === 'authenticated' && (
          <nav className="flex items-center gap-2 text-sm">
            <Link href="/classes" className="rounded-md px-3 py-1.5 hover:bg-muted">
              Classes
            </Link>
            <Link href="/account" className="rounded-md px-3 py-1.5 hover:bg-muted">
              {state.user.fullName.split(' ')[0]}
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                logout();
                router.replace('/auth');
              }}
            >
              Sign out
            </Button>
          </nav>
        )}
      </div>
    </header>
  );
}
