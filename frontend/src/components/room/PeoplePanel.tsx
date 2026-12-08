'use client';

import { useState } from 'react';
import { Hand, Mic } from 'lucide-react';
import { toast } from 'sonner';
import { RoleBadge } from '@/components/RoleBadge';
import { VirtualList } from '@/components/VirtualList';
import { Button } from '@/components/ui/button';
import type { ClassRole, Grant, MediaKind, Participant } from '@/lib/api';

/**
 * Everyone in the room (virtualised for 500+). Staff can select a person to
 * open their actions: allow to speak / camera / screen, mute, remove. The host
 * can also make someone co-host (or undo it) without leaving the room.
 */
export function PeoplePanel({
  participants,
  myUserId,
  myRole,
  grants,
  raised,
  speaking,
  onGrant,
  onMute,
  onRemove,
  onSetCohost,
  height,
}: {
  participants: Participant[];
  myUserId: string;
  myRole: ClassRole;
  grants: Record<string, Grant>;
  raised: Set<string>;
  /** Users with a live microphone track. */
  speaking: Set<string>;
  onGrant: (userId: string, patch: Partial<Grant>) => Promise<unknown>;
  onMute: (userId: string) => Promise<unknown>;
  onRemove: (userId: string) => Promise<unknown>;
  /** Host only: make someone co-host (true) or a student again (false). */
  onSetCohost?: (userId: string, makeCohost: boolean) => Promise<unknown>;
  height: number;
}) {
  const staff = myRole === 'host' || myRole === 'cohost';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = participants.find((p) => p.userId === selectedId) ?? null;

  const act = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const grant = selected ? (grants[selected.userId] ?? { audio: null, video: null, screen: null }) : null;
  const toggleGrant = (kind: MediaKind, label: string) => {
    if (!selected || !grant) return null;
    const allowed = grant[kind] === 'allow';
    return (
      <Button
        size="sm"
        variant={allowed ? 'default' : 'outline'}
        onClick={() =>
          act(() => onGrant(selected.userId, { [kind]: allowed ? null : 'allow' }), allowed ? `${label} permission removed` : `${label} allowed`)
        }
      >
        {allowed ? `Revoke ${label}` : `Allow ${label}`}
      </Button>
    );
  };

  const canModerate = (p: Participant) =>
    staff && p.userId !== myUserId && p.role !== 'host' && !(myRole === 'cohost' && p.role === 'cohost');

  return (
    <div className="flex h-full flex-col">
      <VirtualList
        items={participants}
        rowHeight={44}
        height={selected ? Math.max(160, height - 150) : height}
        getKey={(p) => p.userId}
        renderRow={(p) => (
          <button
            type="button"
            disabled={!canModerate(p)}
            onClick={() => setSelectedId(selectedId === p.userId ? null : p.userId)}
            className={`flex h-full w-full items-center justify-between gap-2 px-4 text-left enabled:hover:bg-muted/60 ${selectedId === p.userId ? 'bg-muted' : ''}`}
          >
            <span className="flex min-w-0 items-center gap-2 truncate text-sm">
              {p.fullName}
              {p.userId === myUserId && <span className="text-muted-foreground">(you)</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {raised.has(p.userId) && <Hand className="size-4 text-amber-600" aria-label="Hand raised" />}
              {speaking.has(p.userId) && <Mic className="size-4 text-emerald-600" aria-label="Microphone on" />}
              {p.role !== 'student' && <RoleBadge role={p.role} />}
            </span>
          </button>
        )}
      />

      {selected && canModerate(selected) && (
        <div className="space-y-2 border-t p-3">
          <p className="text-sm font-medium">{selected.fullName}</p>
          {selected.role === 'student' && (
            <div className="flex flex-wrap gap-2">
              {toggleGrant('audio', 'speaking')}
              {toggleGrant('video', 'camera')}
              {toggleGrant('screen', 'screen')}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {myRole === 'host' && onSetCohost && (
              <Button
                size="sm"
                variant={selected.role === 'cohost' ? 'default' : 'outline'}
                onClick={() => {
                  const make = selected.role === 'student';
                  void act(
                    () => onSetCohost(selected.userId, make),
                    make ? `${selected.fullName} is now a co-host` : `${selected.fullName} is no longer a co-host`,
                  );
                }}
              >
                {selected.role === 'student' ? 'Make co-host' : 'Remove co-host'}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => act(() => onMute(selected.userId), `${selected.fullName} muted`)}>
              Mute
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                if (!window.confirm(`Remove ${selected.fullName} from this class session? They cannot rejoin unless readmitted.`)) return;
                void act(() => onRemove(selected.userId), `${selected.fullName} removed`).then(() => setSelectedId(null));
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
