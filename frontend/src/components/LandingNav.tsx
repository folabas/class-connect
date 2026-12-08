'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowRight01Icon, Cancel01Icon, Login01Icon, UserAdd01Icon, UserCircle02Icon } from '@hugeicons/core-free-icons';
import { useAuth } from '@/providers/AuthProvider';

export function LandingNav() {
  const { state } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAuthModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authModalOpen]);

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-neutral-100 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center">
            <Image
              src="/brand/klass-wordmark.png"
              alt="KLASS"
              width={116}
              height={32}
              priority
              className="h-7 w-auto object-contain"
            />
          </Link>

          {state.status === 'authenticated' ? (
            <Link
              href="/classes"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-neutral-950 px-4 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
            >
              <span>My Classes</span>
              <HugeiconsIcon icon={ArrowRight01Icon} size={15} />
            </Link>
          ) : (
            <>
              <Link
                href="/auth"
                className="hidden h-9 items-center justify-center rounded-full border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900 transition-colors hover:border-neutral-300 hover:bg-neutral-50 sm:inline-flex"
              >
                Sign in or create account
              </Link>

              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                aria-label="Sign in or create account"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-900 transition-colors hover:bg-neutral-50 sm:hidden"
              >
                <HugeiconsIcon icon={UserCircle02Icon} size={20} />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Mobile Auth Choice Modal */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
          onClick={() => setAuthModalOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-neutral-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="auth-modal-title" className="text-lg font-semibold tracking-tight text-neutral-950">
                  Welcome to KLASS
                </h2>
                <p className="mt-1 text-sm text-neutral-500">
                  Choose how you’d like to continue.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Close modal"
                className="rounded-full p-1.5 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={18} />
              </button>
            </div>

            <div className="mt-6 flex flex-col gap-3">
              <Link
                href="/auth"
                onClick={() => setAuthModalOpen(false)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-neutral-950 px-5 text-sm font-medium text-white transition-colors hover:bg-neutral-800"
              >
                <HugeiconsIcon icon={Login01Icon} size={17} />
                <span>Sign in</span>
              </Link>

              <Link
                href="/auth?mode=signup"
                onClick={() => setAuthModalOpen(false)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-neutral-200 bg-white px-5 text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-50"
              >
                <HugeiconsIcon icon={UserAdd01Icon} size={17} />
                <span>Create an account</span>
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
