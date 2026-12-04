import type { ClassRole, SessionStatus } from '@/lib/api';

const ROLE_STYLES: Record<ClassRole, string> = {
  host: 'bg-primary text-primary-foreground',
  cohost: 'bg-sky-100 text-sky-800',
  student: 'bg-muted text-muted-foreground',
};
const ROLE_LABELS: Record<ClassRole, string> = { host: 'Host', cohost: 'Co-host', student: 'Student' };

export function RoleBadge({ role }: { role: ClassRole }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ROLE_STYLES[role]}`}>{ROLE_LABELS[role]}</span>;
}

export function StatusBadge({ status, locked }: { status: SessionStatus; locked?: boolean }) {
  const label =
    status === 'live' ? 'Live' : status === 'waiting' ? 'Waiting for host' : status === 'ended' ? 'Ended' : 'Cancelled';
  const style =
    status === 'live'
      ? 'bg-red-600 text-white'
      : status === 'waiting'
        ? 'bg-amber-100 text-amber-900'
        : 'bg-muted text-muted-foreground';
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>
      {locked && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Locked</span>}
    </span>
  );
}
