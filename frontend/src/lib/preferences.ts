'use client';

import { useCallback, useSyncExternalStore } from 'react';

export type AvatarStyle = 'solid' | 'slate' | 'outline';

export interface UserPreferences {
  avatarStyle: AvatarStyle;
  keyboardShortcuts: boolean;
  showLiveTimer: boolean;
  joinMicMuted: boolean;
  joinCamOff: boolean;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  avatarStyle: 'solid',
  keyboardShortcuts: true,
  showLiveTimer: true,
  joinMicMuted: true,
  joinCamOff: true,
};

const STORAGE_KEY = 'klass.preferences';
const EVENT_NAME = 'klass-preferences-change';

let cachedRaw: string | null = null;
let cachedParsed: UserPreferences = DEFAULT_PREFERENCES;

export function readPreferences(): UserPreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    cachedParsed = raw ? { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<UserPreferences>) } : DEFAULT_PREFERENCES;
    return cachedParsed;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writePreferences(next: UserPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(next);
    cachedRaw = serialized;
    cachedParsed = next;
    window.localStorage.setItem(STORAGE_KEY, serialized);
    window.dispatchEvent(new Event(EVENT_NAME));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function subscribe(callback: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) callback();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(EVENT_NAME, callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(EVENT_NAME, callback);
  };
}

export function usePreferences() {
  const prefs = useSyncExternalStore(subscribe, readPreferences, () => DEFAULT_PREFERENCES);

  const updatePref = useCallback(<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    const curr = readPreferences();
    writePreferences({ ...curr, [key]: value });
  }, []);

  return { prefs, updatePref };
}

export function avatarClassName(style: AvatarStyle): string {
  switch (style) {
    case 'slate':
      return 'border-neutral-300 bg-neutral-200 text-neutral-900';
    case 'outline':
      return 'border-neutral-950 bg-white text-neutral-950';
    case 'solid':
    default:
      return 'border-neutral-950 bg-neutral-950 text-white';
  }
}
