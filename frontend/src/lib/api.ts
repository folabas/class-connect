/** Base URL of the ClassConnect API, used for both HTTP and the socket connection. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000';

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  message?: string;
  code?: string;
  fields?: Record<string, string>;
}

/** An API failure with the server's machine code and per-field messages. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0, 'NETWORK_ERROR');
  }

  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!response.ok || !body.success || body.data === undefined) {
    throw new ApiError(
      body.message ?? `Request failed (${response.status})`,
      response.status,
      body.code,
      body.fields,
    );
  }
  return body.data;
}

/** GET shorthand. */
export function apiGet<T>(path: string, token?: string | null): Promise<T> {
  return apiRequest<T>(path, { token });
}

/* ---------------------------------------------------------------------- */
/* Shared types (mirror the backend)                                      */
/* ---------------------------------------------------------------------- */

export interface HealthStatus {
  service: string;
  timestamp: string;
  turnConfigured: boolean;
  cloudflareTurn: 'unconfigured' | 'unchecked' | 'ok' | 'rejected' | 'unreachable';
  sfuConfigured: boolean;
}

export interface Department {
  code: string;
  name: string;
}

export interface Institution {
  departments: Department[];
  matric: { pattern: string; example: string };
}

export interface User {
  id: string;
  email: string;
  fullName: string;
  matricNumber: string;
  department: string;
  createdAt: string;
}

export interface AuthResult {
  token: string;
  user: User;
}

export interface RegisterInput {
  fullName: string;
  email: string;
  password: string;
  matricNumber: string;
  department: string;
}

/* ---------------------------------------------------------------------- */
/* Classes & sessions (Phase 2)                                           */
/* ---------------------------------------------------------------------- */

export type ClassRole = 'host' | 'cohost' | 'student';
export type SessionStatus = 'waiting' | 'live' | 'ended' | 'cancelled';

export const isStaff = (role: ClassRole | null | undefined) => role === 'host' || role === 'cohost';

export interface RoomPermissions {
  studentAudio: boolean;
  studentVideo: boolean;
  studentScreen: boolean;
  studentChat: boolean;
  slowModeSeconds: number;
}

export interface SessionView {
  id: string;
  classId: string;
  status: SessionStatus;
  openedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  endedReason: 'host_ended' | 'not_started_timeout' | null;
  locked: boolean;
  permissions: RoomPermissions;
  peakParticipants: number;
  participantCount?: number;
}

export interface ClassView {
  id: string;
  title: string;
  courseCode: string | null;
  joinCode: string;
  hostId: string;
  maxParticipants: number;
  createdAt: string;
  role: ClassRole | null;
  hostName?: string | null;
  openSession?: SessionView | null;
}

export interface ClassMemberView {
  userId: string;
  role: ClassRole;
  fullName: string;
  matricNumber: string | null;
  department: string | null;
  joinedAt: string;
}

export interface Participant {
  userId: string;
  fullName: string;
  role: ClassRole;
  joinedAt: string;
}

export interface RoomState {
  session: SessionView;
  you: { userId: string; fullName: string; role: ClassRole };
  participants: Participant[];
  count: number;
}

export interface ParticipantsDelta {
  joined: Participant[];
  left: string[];
  updated: Participant[];
  count: number;
}

/** Socket acknowledgement shape. */
export type Ack<T = object> = ({ ok: true } & T) | { ok: false; code: string; message: string };

/* ---------------------------------------------------------------------- */
/* Phases 3-6: media, permissions, chat, attendance                       */
/* ---------------------------------------------------------------------- */

export type MediaKind = 'audio' | 'video' | 'screen';
export type GrantValue = 'allow' | 'deny' | null;
export interface Grant {
  audio: GrantValue;
  video: GrantValue;
  screen: GrantValue;
}
export interface EffectivePermissions {
  audio: boolean;
  video: boolean;
  screen: boolean;
  chat: boolean;
}

/** Mirrors backend services/permissions.ts so the UI can react instantly. */
export function effectivePermissions(role: ClassRole, room: RoomPermissions, grant: Grant): EffectivePermissions {
  const staff = isStaff(role);
  const one = (kind: MediaKind, roomSwitch: boolean) =>
    staff ? true : grant[kind] === 'allow' ? true : grant[kind] === 'deny' ? false : roomSwitch;
  return {
    audio: one('audio', room.studentAudio),
    video: one('video', room.studentVideo),
    screen: one('screen', room.studentScreen),
    chat: staff || room.studentChat,
  };
}

export interface TrackView {
  userId: string;
  kind: MediaKind;
  trackName: string;
}

export interface ChatMessage {
  id: string;
  userId: string;
  senderName: string;
  senderRole: ClassRole;
  text: string | null;
  deleted: boolean;
  createdAt: string;
}

export interface RaisedHand {
  userId: string;
  fullName: string;
  raisedAt: string;
}

export interface FullRoomState extends RoomState {
  you: RoomState['you'] & { grant: Grant; permissions: EffectivePermissions; handRaised: boolean };
  chat: { messages: ChatMessage[]; hasMore: boolean };
  media: { enabled: boolean; tracks: TrackView[] };
  staff?: { hands: RaisedHand[]; grants: Record<string, Grant> };
}

export interface AttendanceRow {
  userId: string;
  fullName: string;
  matricNumber: string;
  /** Stored code, e.g. CSC. */
  department: string;
  /** Full name, e.g. Computer Science: show this, never the code. */
  departmentName: string;
  role: ClassRole;
  firstJoinedAt: string;
  lastLeftAt: string | null;
  inClass: boolean;
  totalSeconds: number;
  lobbySeconds: number;
  percent: number;
  joinCount: number;
}

export interface AttendanceReport {
  session: SessionView;
  classSeconds: number;
  rows: AttendanceRow[];
  summary?: { attended: number; inClass: number };
}

/** Download an authenticated file (e.g. CSV) without putting the token in a URL. */
export async function downloadFile(path: string, token: string, fallbackName: string) {
  const response = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new ApiError(`Download failed (${response.status})`, response.status);
  const blob = await response.blob();
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatMinutes(seconds: number) {
  const m = Math.floor(seconds / 60);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m ${String(Math.floor(seconds % 60)).padStart(2, '0')}s`;
}
