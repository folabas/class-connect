'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import { AppHeader } from '@/components/AppHeader';
import { AppFooter } from '@/components/AppFooter';
import { RequireAuth } from '@/components/RequireAuth';
import { StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useResource } from '@/hooks/useResource';
import { apiGet, downloadFile, formatMinutes, isStaff, type AttendanceReport, type ClassView } from '@/lib/api';

/**
 * Attendance for one session. Staff see everyone with CSV export; students see
 * their own time. Totals include lobby time; % is against taught time (ADR-007).
 */
export default function SessionAttendancePage() {
  const { code, sessionId } = useParams<{ code: string; sessionId: string }>();
  return (
    <RequireAuth>
      {({ token }) => (
        <div className="flex min-h-screen flex-col bg-white text-neutral-950">
          <AppHeader backHref={`/class/${code}`} />
          <div className="flex-1">
            <Report code={code} sessionId={sessionId} token={token} />
          </div>
          <AppFooter />
        </div>
      )}
    </RequireAuth>
  );
}

type SortKey = 'department' | 'name' | 'time' | 'matric';

function Report({ code, sessionId, token }: { code: string; sessionId: string; token: string }) {
  const { data, error } = useResource(
    `report:${sessionId}`,
    async () => {
      const [report, info] = await Promise.all([
        apiGet<AttendanceReport>(`/api/sessions/${sessionId}/attendance`, token),
        apiGet<{ class: ClassView }>(`/api/sessions/${sessionId}`, token),
      ]);
      return { report, cls: info.class };
    },
    { intervalMs: 15_000 },
  );
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('department');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = (data?.report.rows ?? []).filter(
      (r) => !q || r.fullName.toLowerCase().includes(q) || r.matricNumber.toLowerCase().includes(q) || r.departmentName.toLowerCase().includes(q),
    );
    return filtered.sort((a, b) =>
      sort === 'time'
        ? b.totalSeconds - a.totalSeconds
        : sort === 'matric'
          ? a.matricNumber.localeCompare(b.matricNumber)
          : sort === 'department'
            ? a.departmentName.localeCompare(b.departmentName) || a.fullName.localeCompare(b.fullName)
            : a.fullName.localeCompare(b.fullName),
    );
  }, [data, query, sort]);

  if (error) return <main className="px-6 py-16 text-center text-destructive">{error.message}</main>;
  if (!data) return <main className="px-6 py-16 text-center text-muted-foreground">Loading…</main>;

  const { report, cls } = data;
  const staff = isStaff(cls.role);
  const s = report.session;
  const downloadExcel = () =>
    downloadFile(`/api/sessions/${sessionId}/attendance.xlsx`, token, 'attendance.xlsx').catch((e) => toast.error((e as Error).message));
  const download = (detail: boolean) =>
    downloadFile(`/api/sessions/${sessionId}/attendance.csv${detail ? '?detail=segments' : ''}`, token, 'attendance.csv').catch((e) =>
      toast.error((e as Error).message),
    );

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href={`/class/${code}`} className="text-sm text-neutral-500 hover:underline">
            ← {cls.title}
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-950">Attendance</h1>
          <p className="mt-1 text-sm text-neutral-500">
            {s.startedAt ? new Date(s.startedAt).toLocaleString() : `Opened ${new Date(s.openedAt).toLocaleString()}`}
            {report.classSeconds > 0 && ` · ${formatMinutes(report.classSeconds)} taught`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={s.status} />
          {staff && (
            <>
              <Button onClick={() => void downloadExcel()} title="One table per department">
                Excel by department
              </Button>
              <Button variant="outline" onClick={() => void download(false)}>
                CSV
              </Button>
              <Button variant="ghost" onClick={() => void download(true)}>
                Join/leave detail
              </Button>
            </>
          )}
        </div>
      </div>

      {staff && (
        <div className="flex flex-wrap items-center gap-3">
          <Input className="max-w-xs" placeholder="Search name, matric, department" value={query} onChange={(e) => setQuery(e.target.value)} />
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Sort
            <select className="rounded-md border bg-transparent px-2 py-1" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="department">Department</option>
              <option value="name">Name</option>
              <option value="matric">Matric number</option>
              <option value="time">Time in class</option>
            </select>
          </label>
          <span className="text-sm text-muted-foreground">
            {report.rows.filter((r) => r.role === 'student').length} students attended
          </span>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Matric number</th>
              <th className="px-4 py-2 font-medium">Dept</th>
              <th className="px-4 py-2 text-right font-medium">Time</th>
              <th className="px-4 py-2 text-right font-medium">Lobby</th>
              <th className="px-4 py-2 text-right font-medium">% of class</th>
              <th className="px-4 py-2 text-right font-medium">Joins</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.userId}>
                <td className="px-4 py-2">
                  <span className={`mr-2 inline-block size-2 rounded-full ${r.inClass ? 'bg-emerald-500' : 'bg-muted-foreground/30'}`} title={r.inClass ? 'In class now' : 'Left'} />
                  {r.fullName}
                  {r.role !== 'student' && <span className="ml-2 text-xs text-muted-foreground">({r.role})</span>}
                </td>
                <td className="px-4 py-2 font-mono text-xs">{r.matricNumber}</td>
                <td className="px-4 py-2">{r.departmentName}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatMinutes(r.totalSeconds)}</td>
                <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{formatMinutes(r.lobbySeconds)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.percent.toFixed(1)}%</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.joinCount}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No attendance recorded{query ? ' for that search' : ''}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
