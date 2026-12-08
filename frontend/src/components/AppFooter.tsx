import Image from 'next/image';
import Link from 'next/link';

export function AppFooter({ variant = 'compact' }: { variant?: 'compact' | 'landing' }) {
  if (variant === 'landing') {
    return (
      <footer className="border-t border-neutral-200 bg-white text-neutral-600">
        <div className="mx-auto max-w-6xl px-6 py-14">
          <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
            <div className="flex flex-col gap-3">
              <Image
                src="/brand/klass-wordmark.png"
                alt="KLASS"
                width={120}
                height={34}
                className="h-7 w-auto self-start object-contain"
              />
              <p className="max-w-xs text-sm leading-relaxed text-neutral-500">
                Reliable live classrooms built for university lectures, study groups, and automatic attendance.
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Platform</p>
              <ul className="flex flex-col gap-2 text-sm">
                <li>
                  <Link href="/classes?action=join" className="text-neutral-600 transition-colors hover:text-neutral-950">
                    Join a Class
                  </Link>
                </li>
                <li>
                  <Link href="/classes?action=create" className="text-neutral-600 transition-colors hover:text-neutral-950">
                    Create a Class
                  </Link>
                </li>
                <li>
                  <Link href="/classes" className="text-neutral-600 transition-colors hover:text-neutral-950">
                    My Classes
                  </Link>
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Account</p>
              <ul className="flex flex-col gap-2 text-sm">
                <li>
                  <Link href="/auth" className="text-neutral-600 transition-colors hover:text-neutral-950">
                    Sign in
                  </Link>
                </li>
                <li>
                  <Link href="/auth?mode=signup" className="text-neutral-600 transition-colors hover:text-neutral-950">
                    Create account
                  </Link>
                </li>
                <li>
                  <Link href="/account" className="text-neutral-600 transition-colors hover:text-neutral-950">
                    Profile & Settings
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-neutral-100 pt-8 sm:flex-row">
            <span className="text-xs text-neutral-500">
              © {new Date().getFullYear()} KLASS. All rights reserved.
            </span>
            <p className="text-xs text-neutral-500">
              Sponsored by{' '}
              <a
                href="https://waltiklabs.vercel.app"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-4 transition-colors hover:decoration-neutral-900"
              >
                Waltik Labs
              </a>
            </p>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="border-t border-neutral-200 bg-white text-neutral-600">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-7 sm:flex-row">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Image
            src="/brand/klass-wordmark.png"
            alt="KLASS"
            width={100}
            height={28}
            className="h-6 w-auto object-contain"
          />
          <span className="text-xs text-neutral-300">·</span>
          <span className="text-xs text-neutral-500">Video Conferencing for Students</span>
          <span className="text-xs text-neutral-300">·</span>
          <span className="text-xs text-neutral-500">
            © {new Date().getFullYear()} KLASS
          </span>
        </div>

        <p className="text-xs text-neutral-500">
          Sponsored by{' '}
          <a
            href="https://waltiklabs.vercel.app"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-4 transition-colors hover:decoration-neutral-900"
          >
            Waltik Labs
          </a>
        </p>
      </div>
    </footer>
  );
}
