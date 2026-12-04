import Link from 'next/link';
import { apiGet, API_URL, type HealthStatus } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * Phase 0 placeholder: proves the frontend can reach the API and shows which
 * media services are configured. Replaced by the real landing page later.
 */
export const dynamic = 'force-dynamic';

async function loadHealth(): Promise<{ health?: HealthStatus; error?: string }> {
  try {
    return { health: await apiGet<HealthStatus>('/api/health') };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

const TURN_LABELS: Record<HealthStatus['cloudflareTurn'], string> = {
  ok: 'Working',
  unchecked: 'Keys set, not checked yet',
  rejected: 'Key rejected by Cloudflare',
  unreachable: 'Cloudflare unreachable',
  unconfigured: 'Not configured',
};

function StatusRow({ label, ok, okText, badText }: { label: string; ok: boolean; okText: string; badText: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={`text-sm font-medium ${ok ? 'text-emerald-600' : 'text-amber-600'}`}>
        {ok ? okText : badText}
      </span>
    </div>
  );
}

export default async function Home() {
  const { health, error } = await loadHealth();

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">ClassConnect</h1>
        <p className="mt-2 text-muted-foreground">
          Live online classes for 500+ students, with host controls, chat and automatic attendance.
        </p>
      </div>

      <div className="flex gap-3">
        <Link href="/auth" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          Sign in or create account
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>System status</CardTitle>
          <CardDescription>API at {API_URL}</CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          <StatusRow label="API" ok={Boolean(health)} okText="Online" badText={`Unreachable${error ? `: ${error}` : ''}`} />
          {health && (
            <>
              <StatusRow
                label="TURN relay (Cloudflare)"
                ok={health.cloudflareTurn === 'ok'}
                okText="Working"
                badText={TURN_LABELS[health.cloudflareTurn]}
              />
              <StatusRow
                label="Cloudflare SFU"
                ok={health.sfuConfigured}
                okText="Configured"
                badText="Not configured yet (Phase 3)"
              />
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
