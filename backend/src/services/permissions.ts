/**
 * The single "may this person do X" check, used by the media gate, chat and
 * the UI state. Rules: docs/04-PERMISSIONS.md section 4.3.
 */

import type { RoomPermissions } from '../models/Class';
import { isStaff, type ClassRole } from '../models/ClassMember';
import type { GrantView, MediaKind } from '../models/PermissionGrant';

const ROOM_SWITCH: Record<MediaKind, keyof RoomPermissions> = {
    audio: 'studentAudio',
    video: 'studentVideo',
    screen: 'studentScreen',
};

export function canPublish(role: ClassRole, room: RoomPermissions, grant: GrantView, kind: MediaKind): boolean {
    if (isStaff(role)) return true;
    if (grant[kind] === 'allow') return true;
    if (grant[kind] === 'deny') return false;
    return Boolean(room[ROOM_SWITCH[kind]]);
}

export interface EffectivePermissions {
    audio: boolean;
    video: boolean;
    screen: boolean;
    chat: boolean;
}

export function effectivePermissions(role: ClassRole, room: RoomPermissions, grant: GrantView): EffectivePermissions {
    return {
        audio: canPublish(role, room, grant, 'audio'),
        video: canPublish(role, room, grant, 'video'),
        screen: canPublish(role, room, grant, 'screen'),
        chat: isStaff(role) || room.studentChat,
    };
}

/** Kinds allowed before but not after: these must be force-stopped. */
export function revokedKinds(before: EffectivePermissions, after: EffectivePermissions): MediaKind[] {
    return (['audio', 'video', 'screen'] as MediaKind[]).filter((k) => before[k] && !after[k]);
}

/** Validates a partial update to the room switches; unknown keys are dropped. */
export function parseRoomPatch(input: unknown): Partial<RoomPermissions> {
    const patch: Partial<RoomPermissions> = {};
    const src = (input ?? {}) as Record<string, unknown>;
    for (const key of ['studentAudio', 'studentVideo', 'studentScreen', 'studentChat'] as const) {
        if (typeof src[key] === 'boolean') patch[key] = src[key] as boolean;
    }
    if (typeof src.slowModeSeconds === 'number' && Number.isFinite(src.slowModeSeconds)) {
        patch.slowModeSeconds = Math.min(300, Math.max(0, Math.round(src.slowModeSeconds)));
    }
    return patch;
}
