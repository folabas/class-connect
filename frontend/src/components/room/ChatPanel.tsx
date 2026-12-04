'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ChatMessage, SessionStatus } from '@/lib/api';
import { RoleBadge } from '@/components/RoleBadge';

/**
 * Room chat. Keeps the newest 300 messages in memory (older ones load on
 * demand); at most a few hundred short rows, so plain rendering is fine.
 */
export function ChatPanel({
  messages,
  hasMore,
  myUserId,
  canChat,
  status,
  staff,
  onSend,
  onDelete,
  onLoadOlder,
}: {
  messages: ChatMessage[];
  hasMore: boolean;
  myUserId: string;
  canChat: boolean;
  status: SessionStatus;
  staff: boolean;
  onSend: (text: string) => Promise<unknown>;
  onDelete: (messageId: string) => Promise<unknown>;
  onLoadOlder: () => Promise<unknown>;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    setSending(true);
    try {
      await onSend(value);
      setText('');
      stickToBottom.current = true;
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const disabledReason = status !== 'live' ? 'Chat opens when the class starts.' : !canChat ? 'The host has turned off chat.' : null;

  return (
    <div className="flex h-full flex-col">
      <div
        ref={listRef}
        className="flex-1 space-y-3 overflow-y-auto px-4 py-3"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        aria-live="polite"
      >
        {hasMore && (
          <button type="button" className="w-full text-center text-xs text-muted-foreground underline" onClick={() => void onLoadOlder()}>
            Load earlier messages
          </button>
        )}
        {messages.length === 0 && <p className="text-center text-sm text-muted-foreground">No messages yet.</p>}
        {messages.map((m) => (
          <div key={m.id} className="group text-sm">
            <div className="flex items-center gap-2">
              <span className="font-medium">{m.userId === myUserId ? 'You' : m.senderName}</span>
              {m.senderRole !== 'student' && <RoleBadge role={m.senderRole} />}
              <span className="text-xs text-muted-foreground">
                {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
              {staff && !m.deleted && (
                <button
                  type="button"
                  className="ml-auto opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                  aria-label="Delete message"
                  onClick={() => onDelete(m.id).catch((e) => toast.error((e as Error).message))}
                >
                  <Trash2 className="size-3.5 text-muted-foreground" />
                </button>
              )}
            </div>
            <p className={`whitespace-pre-wrap break-words ${m.deleted ? 'italic text-muted-foreground' : ''}`}>
              {m.deleted ? 'Message removed by the host' : m.text}
            </p>
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t p-3">
        <Input
          aria-label="Message"
          placeholder={disabledReason ?? 'Message the class'}
          value={text}
          maxLength={500}
          disabled={Boolean(disabledReason) || sending}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={Boolean(disabledReason) || sending || !text.trim()}>
          Send
        </Button>
      </form>
    </div>
  );
}
