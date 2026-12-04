'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { useResource } from '@/hooks/useResource';
import { apiGet, downloadFile, formatMinutes, type AttendanceReport, type RaisedHand, type RoomPermissions } from '@/lib/api';
import { VirtualList } from '@/components/VirtualList';

/* ---------------------------------------------------------------------- */
/* Raised hands                                                           */
/* ---------------------------------------------------------------------- */

export function HandsPanel({
  hands,
  onAllowSpeak,
  onLower,
}: {
  hands: RaisedHand[];
  onAllowSpeak: (userId: string) => Promise<unknown>;
  onLower: (userId: string) => Promise<unknown>;
}) {
  if (!hands.length) return <p className="p-4 text-sm text-muted-foreground">No raised hands.</p>;
  return (
    <ul className="divide-y overflow-y-auto">
      {hands.map((h) => (
        <li key={h.userId} className="flex items-center justify-between gap-2 px-4 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{h.fullName}</p>
            <p className="text-xs text-muted-foreground">
              {new Date(h.raisedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
          <div className="flex gap-1">
            <Button size="sm" onClick={() => onAllowSpeak(h.userId).catch((e) => toast.error((e as Error).message))}>
              Allow to speak
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onLower(h.userId).catch((e) => toast.error((e as Error).message))}>
              Dismiss
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ---------------------------------------------------------------------- */
/* Room switches                                                          */
/* ---------------------------------------------------------------------- */

const SWITCHES: { key: keyof RoomPermissions; label: string; help: string }[] = [
  { key: 'studentAudio', label: 'Students can unmute', help: 'Everyone may speak without asking.' },
  { key: 'studentVideo', label: 'Students can turn on camera', help: 'Shows a paged gallery of student cameras.' },
  { key: 'studentScreen', label: 'Students can share screen', help: '' },
  { key: 'studentChat', label: 'Students can chat', help: '' },
];

export function HostSettings({
  permissions,
  onChange,
}: {
  permissions: RoomPermissions;
  onChange: (patch: Partial<RoomPermissions>) => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const save = async (patch: Partial<RoomPermissions>) => {
    setSaving(true);
    try {
      await onChange(patch);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        Turning a switch off stops that media for every student immediately. You can still allow individual students from the People tab.
      </p>
      {SWITCHES.map((s) => (
        <label key={s.key} className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{s.label}</span>
            {s.help && <span className="block text-xs text-muted-foreground">{s.help}</span>}
          </span>
          <input
            type="checkbox"
            className="mt-1 size-4 accent-primary"
            checked={Boolean(permissions[s.key])}
            disabled={saving}
            onChange={(e) => void save({ [s.key]: e.target.checked })}
          />
        </label>
      ))}
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Chat slow mode</span>
        <NativeSelect
          className="w-32"
          value={String(permissions.slowModeSeconds)}
          disabled={saving}
          onChange={(e) => void save({ slowModeSeconds: Number(e.target.value) })}
        >
          <option value="0">Off</option>
          <option value="5">5 seconds</option>
          <option value="15">15 seconds</option>
          <option value="30">30 seconds</option>
          <option value="60">1 minute</option>
        </NativeSelect>
      </label>
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* Live attendance                                                        */
/* ---------------------------------------------------------------------- */

export function AttendancePanel({ sessionId, token, height }: { sessionId: string; token: string; height: number }) {
  const { data, error } = useResource(
    `attendance:${sessionId}`,
    () => apiGet<AttendanceReport>(`/api/sessions/${sessionId}/attendance`, token),
    { intervalMs: 10_000 },
  );

  const download = (detail: boolean) =>
    downloadFile(`/api/sessions/${sessionId}/attendance.csv${detail ? '?detail=segments' : ''}`, token, 'attendance.csv').catch((e) =>
      toast.error((e as Error).message),
    );

  if (error) return <p className="p-4 text-sm text-destructive">{error.message}</p>;
  if (!data) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm">
        <span>
          {data.summary?.inClass ?? 0} in class · {data.summary?.attended ?? data.rows.length} attended
        </span>
        <span className="flex gap-1">
          <Button size="sm" onClick={() => void downloadFile(`/api/sessions/${sessionId}/attendance.xlsx`, token, 'attendance.xlsx').catch((e) => toast.error((e as Error).message))} title="One table per department">
            Excel
          </Button>
          <Button size="sm" variant="outline" onClick={() => void download(false)}>
            CSV
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void download(true)} title="Every join and leave">
            Detail
          </Button>
        </span>
      </div>
      <VirtualList
        items={data.rows}
        rowHeight={52}
        height={height - 45}
        getKey={(r) => r.userId}
        renderRow={(r) => (
          <div className="flex h-full items-center justify-between gap-2 px-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                <span className={`mr-1.5 inline-block size-2 rounded-full ${r.inClass ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
                {r.fullName}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {r.departmentName} · {r.matricNumber}
              </p>
            </div>
            <div className="text-right text-sm tabular-nums">
              <p>{formatMinutes(r.totalSeconds)}</p>
              <p className="text-xs text-muted-foreground">{r.percent.toFixed(0)}%</p>
            </div>
          </div>
        )}
      />
    </div>
  );
}

/** A student's own running time, shown in the room header. */
export function MyTime({ sessionId, token }: { sessionId: string; token: string }) {
  const { data } = useResource(
    `my-attendance:${sessionId}`,
    () => apiGet<AttendanceReport>(`/api/sessions/${sessionId}/attendance`, token),
    { intervalMs: 30_000 },
  );
  const row = data?.rows[0];
  if (!row) return null;
  return <span className="text-sm text-muted-foreground">Your time: {formatMinutes(row.totalSeconds)}</span>;
}
