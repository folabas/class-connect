import Image from 'next/image';
import Link from 'next/link';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowRight01Icon, Clock01Icon, FullScreenIcon, UserGroupIcon, Video01Icon } from '@hugeicons/core-free-icons';
import { AppFooter } from '@/components/AppFooter';
import { LandingNav } from '@/components/LandingNav';

const HIGHLIGHTS = [
  {
    icon: UserGroupIcon,
    title: 'Built for large cohorts',
    description:
      'Host lectures and seminars for hundreds of students simultaneously with adaptive audio, camera, and screen sharing.',
  },
  {
    icon: Clock01Icon,
    title: 'Automatic attendance',
    description:
      'Every participant’s active time is tracked automatically from join to end, ready to export in CSV or Excel.',
  },
  {
    icon: FullScreenIcon,
    title: 'Full-screen focus',
    description:
      'A clean, distraction-free classroom stage with expandable floating controls and dedicated host moderation.',
  },
];

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-white text-neutral-950">
      <LandingNav />

      <main className="flex-1">
        {/* Section 1: Minimalist Hero + Product Preview */}
        <section className="mx-auto flex max-w-6xl flex-col items-center px-6 pt-20 pb-16 text-center sm:pt-28 sm:pb-24">
          <div className="mx-auto flex max-w-4xl flex-col items-center">
            <h1 className="text-5xl font-semibold tracking-tight text-neutral-950 sm:text-7xl lg:text-[5.25rem] lg:leading-[1.03]">
              Live Classrooms,
              <span className="block text-neutral-400">built for focus.</span>
            </h1>

            <p className="mt-6 max-w-xl text-base leading-relaxed text-neutral-600 sm:text-xl">
              Host large cohorts, collaborate in real time, and track attendance automatically, without the clutter.
            </p>

            <div className="mt-10 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
              <Link
                href="/classes?action=join"
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-neutral-950 px-8 text-sm font-medium text-white transition-all hover:bg-neutral-800 sm:w-auto"
              >
                <span>Join a Class</span>
                <HugeiconsIcon icon={ArrowRight01Icon} size={16} />
              </Link>

              <Link
                href="/classes?action=create"
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full border border-neutral-200 bg-white px-8 text-sm font-medium text-neutral-900 transition-all hover:border-neutral-300 hover:bg-neutral-50 sm:w-auto"
              >
                <HugeiconsIcon icon={Video01Icon} size={16} />
                <span>Create a Class</span>
              </Link>
            </div>
          </div>

          {/* Attached Preview Image */}
          <div className="mt-16 w-full max-w-5xl sm:mt-20">
              <Image
                src="/brand/klass-preview.png"
                alt="KLASS desktop and mobile classroom interface"
                width={1400}
                height={1000}
                priority
                className="h-auto w-full rounded-2xl object-contain"
              />
          </div>
        </section>

        {/* Section 2: Minimalist Feature Highlights */}
        <section className="border-t border-neutral-100 bg-neutral-50/50">
          <div className="mx-auto max-w-6xl px-6 py-20 sm:py-24">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-3xl font-semibold tracking-tight text-neutral-950 sm:text-4xl">
                Everything a class needs.
                <span className="block text-neutral-400">Nothing it doesn’t.</span>
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-neutral-600 sm:text-base">
                Designed from the ground up for students and lecturers. Fast on mobile data, crystal clear on laptops.
              </p>
            </div>

            <div className="mt-14 grid gap-6 sm:grid-cols-3">
              {HIGHLIGHTS.map((item) => (
                <div
                  key={item.title}
                  className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-7 transition-colors hover:border-neutral-300"
                >
                  <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl border border-neutral-200 bg-neutral-50 text-neutral-900">
                    <HugeiconsIcon icon={item.icon} size={20} />
                  </div>
                  <h3 className="text-base font-semibold text-neutral-950">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600">{item.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Section 3: Landing Footer */}
      <AppFooter variant="landing" />
    </div>
  );
}
