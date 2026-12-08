'use client';

import Image from 'next/image';
import Link from 'next/link';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowLeft01Icon, BookOpen01Icon } from '@hugeicons/core-free-icons';
import { avatarClassName, usePreferences } from '@/lib/preferences';
import { useAuth } from '@/providers/AuthProvider';

export function AppHeader({ backHref }: { backHref?: string }) {
  const { state } = useAuth();
  const { prefs } = usePreferences();

  const initials =
    state.status === 'authenticated'
      ? state.user.fullName
          .split(' ')
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() ?? '')
          .join('')
      : '';

  return (
    <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-6">
        {backHref ? (
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={18} />
            <span>Back</span>
          </Link>
        ) : (
          <Link href="/classes" className="flex items-center">
            <Image
              src="/brand/klass-wordmark.png"
              alt="KLASS"
              width={110}
              height={30}
              className="h-7 w-auto object-contain"
            />
          </Link>
        )}

        {state.status === 'authenticated' && (
          <nav className="flex items-center gap-1.5 text-sm">
            <Link
              href="/classes"
              aria-label="Classes"
              className="inline-flex items-center gap-2 rounded-full px-3 py-2 text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
            >
              <HugeiconsIcon icon={BookOpen01Icon} size={18} />
              <span className="hidden font-medium sm:inline">Classes</span>
            </Link>
            <Link
              href="/account"
              aria-label={state.user.fullName.split(' ')[0]}
              className="inline-flex items-center gap-2 rounded-full px-2.5 py-1.5 text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
            >
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full border text-[11px] font-semibold ${avatarClassName(prefs.avatarStyle)}`}
              >
                {initials || 'K'}
              </span>
              <span className="hidden font-medium sm:inline">{state.user.fullName.split(' ')[0]}</span>
            </Link>
          </nav>
        )}
      </div>
    </header>
  );
}
