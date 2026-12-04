'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { apiGet, type Institution } from '@/lib/api';
import { useAuth } from '@/providers/AuthProvider';

/**
 * Signed-in landing page for Phase 1: shows the profile captured at sign-up.
 * Becomes the "My classes" dashboard in Phase 2.
 */
export default function AccountPage() {
  const router = useRouter();
  const { state, logout } = useAuth();
  const [departments, setDepartments] = useState<Record<string, string>>({});

  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/auth');
  }, [state.status, router]);

  useEffect(() => {
    apiGet<Institution>('/api/institution')
      .then((i) => setDepartments(Object.fromEntries(i.departments.map((d) => [d.code, d.name]))))
      .catch(() => undefined);
  }, []);

  if (state.status !== 'authenticated') {
    return <main className="flex min-h-screen items-center justify-center text-muted-foreground">Loading…</main>;
  }

  const { user } = state;
  const rows: [string, string][] = [
    ['Full name', user.fullName],
    ['Matric number', user.matricNumber],
    ['Department', departments[user.department] ?? user.department],
    ['Email', user.email],
  ];

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">ClassConnect</h1>
        <Button
          variant="outline"
          onClick={() => {
            logout();
            router.replace('/auth');
          }}
        >
          Sign out
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Your account</CardTitle>
          <CardDescription>These details appear on class attendance records.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4 py-2">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-sm font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Link href="/classes" className="text-center text-sm font-medium underline underline-offset-4">Go to your classes</Link>
    </main>
  );
}
