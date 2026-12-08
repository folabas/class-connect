'use client';

import { useEffect, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Cancel01Icon } from '@hugeicons/core-free-icons';
import { StatusBadge } from '@/components/RoleBadge';
import { Button } from '@/components/ui/button';
import { PeoplePanel } from '@/components/room/PeoplePanel';
import { AttendancePanel, HandsPanel, HostSettings } from '@/components/room/StaffPanels';
import type { ClassRole, Grant, Participant, RaisedHand, RoomPermissions, SessionView } from '@/lib/api';

type Tab = 'permissions' | 'hands' | 'people' | 'attendance';
const LIST_HEIGHT = 440;

/**
 * Host controls as a panel inside the live room. Opening it does not navigate
 * anywhere, so the host's mic, screen share and attendance keep running, and it
 * reuses the room's own connection (no second socket). It sits under the
 * floating control button, which stays usable while the panel is open.
 */
export function HostControlsSheet({
  open,
  onClose,
  sessionId,
  token,
  session,
  role,
  myUserId,
  participants,
  count,
  hands,
  grants,
  raised,
  speaking,
  busy,
  onToggleLock,
  onEnd,
  onSetPermissions,
  onGrant,
  onMute,
  onRemove,
  onSetCohost,
  onLowerHand,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  token: string;
  session: SessionView;
  role: ClassRole;
  myUserId: string;
  participants: Participant[];
  count: number;
  hands: RaisedHand[];
  grants: Record<string, Grant>;
  raised: Set<string>;
  speaking: Set<string>;
  busy: boolean;
  onToggleLock: () => void;
  onEnd: () => void;
  onSetPermissions: (patch: Partial<RoomPermissions>) => Promise<unknown>;
  onGrant: (userId: string, patch: Partial<Grant>) => Promise<unknown>;
  onMute: (userId: string) => Promise<unknown>;
  onRemove: (userId: string) => Promise<unknown>;
  /** Host only: make someone co-host or a student again. */
  onSetCohost?: (userId: string, makeCohost: boolean) => Promise<unknown>;
  onLowerHand: (userId: string) => Promise<unknown>;
}) {
  const [tab, setTab] = useState<Tab>('permissions');

  // Esc closes the panel (but not while typing in a field).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === 'Escape' && tag !== 'INPUT' && tag !== 'TEXTAREA') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'permissions', label: 'Permissions' },
    { id: 'hands', label: 'Hands', badge: hands.length || undefined },
    { id: 'people', label: 'People', badge: count },
    { id: 'attendance', label: 'Attendance' },
  ];

  return (
    <aside
      role="dialog"
      aria-label="Host controls"
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white shadow-2xl"
    >
      <div className="flex items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">Host controls</p>
          <div className="mt-0.5 flex items-center gap-2">
            <StatusBadge status={session.status} locked={session.locked} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={onToggleLock}>
            {session.locked ? 'Unlock' : 'Lock room'}
          </Button>
          {role === 'host' && (
            <Button size="sm" variant="destructive" disabled={busy} onClick={onEnd}>
              End class
            </Button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close host controls"
            title="Close (Esc)"
            className="rounded-full p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={18} />
          </button>
        </div>
      </div>

      <div role="tablist" className="flex overflow-x-auto border-b border-neutral-100 px-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-sm ${
              tab === t.id ? 'border-b-2 border-neutral-950 font-medium text-neutral-950' : 'text-neutral-500 hover:text-neutral-900'
            }`}
          >
            {t.label}
            {t.badge !== undefined && (
              <span className="rounded-full bg-neutral-100 px-1.5 text-xs tabular-nums text-neutral-700">{t.badge}</span>
            )}
          </button>
        ))}
      </div>

      {/* Bottom padding keeps content clear of the floating control button. */}
      <div className="flex-1 overflow-y-auto pb-24">
        {tab === 'permissions' && <HostSettings permissions={session.permissions} onChange={onSetPermissions} />}
        {tab === 'hands' && (
          <HandsPanel hands={hands} onAllowSpeak={(userId) => onGrant(userId, { audio: 'allow' })} onLower={onLowerHand} />
        )}
        {tab === 'people' && (
          <PeoplePanel
            participants={participants}
            myUserId={myUserId}
            myRole={role}
            grants={grants}
            raised={raised}
            speaking={speaking}
            onGrant={onGrant}
            onMute={onMute}
            onRemove={onRemove}
            onSetCohost={onSetCohost}
            height={LIST_HEIGHT}
          />
        )}
        {tab === 'attendance' && (
          <div style={{ height: LIST_HEIGHT + 45 }}>
            <AttendancePanel sessionId={sessionId} token={token} height={LIST_HEIGHT + 45} />
          </div>
        )}
      </div>
    </aside>
  );
}
