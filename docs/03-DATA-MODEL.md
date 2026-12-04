# 3. Data Model (MongoDB / Mongoose)

Design rule: **no unbounded arrays inside documents.** With 500 participants and repeated rejoins, anything per-participant or per-event lives in its own collection.

```mermaid
erDiagram
    USER ||--o{ CLASS : "hosts"
    CLASS ||--o{ CLASS_MEMBER : "has"
    USER ||--o{ CLASS_MEMBER : "is"
    CLASS ||--o{ CLASS_SESSION : "runs"
    CLASS_SESSION ||--o{ ATTENDANCE_RECORD : "has"
    CLASS_SESSION ||--o{ ATTENDANCE_SEGMENT : "has"
    USER ||--o{ ATTENDANCE_RECORD : "has"
    CLASS_SESSION ||--o{ MESSAGE : "has"
    CLASS_SESSION ||--o{ PERMISSION_GRANT : "has"
```

Departments are **not a collection**. They are a hardcoded list in `backend/src/config/institution.ts`, together with the matric number pattern.

## User

| Field | Type | Notes |
|---|---|---|
| `fullName` | string, required | |
| `email` | string, required, **unique**, lower-case | |
| `password` | string, required, `select: false` | bcrypt hash |
| `matricNumber` | string, required, **unique** | Trimmed + upper-cased before save; must match the pattern in `config/institution.ts` (e.g. `LCU/UG/23/25792`) |
| `department` | string, required | Must be one of the codes in the hardcoded list |
| `createdAt`, `updatedAt` | Date | |

No account type: anyone can host. Roles live on `ClassMember`.

Indexes: `{ email: 1 } unique`, `{ matricNumber: 1 } unique`, `{ department: 1 }`.

## Institution config (code, not database)

`backend/src/config/institution.ts`, shared with the frontend sign-up form via `GET /api/institution`:

```ts
export const DEPARTMENTS = [
  { code: 'CSC', name: 'Computer Science' },
  { code: 'SEN', name: 'Software Engineering' },
  { code: 'CIS', name: 'Computer and Information Science' },
  { code: 'CEE', name: 'Computer and Electronics Engineering' },
  { code: 'CYB', name: 'Cybersecurity' },
  { code: 'CSE', name: 'Computer Science and Economics' },
  { code: 'IFT', name: 'Information Technology' },
  { code: 'IFS', name: 'Information Systems' },
] as const;

export const MATRIC_PATTERN = /^LCU\/[A-Z]{2,4}\/\d{2}\/\d{3,6}$/;
export const MATRIC_EXAMPLE = 'LCU/UG/23/25792';
```

## Class

The persistent "room" a lecturer teaches in (e.g. "CSC 301, Data Structures").

| Field | Type | Notes |
|---|---|---|
| `title` | string | |
| `courseCode` | string | optional |
| `hostId` | ObjectId → User | Owner |
| `joinCode` | string, **unique** | Short code for links |
| `defaultPermissions` | object | Room-wide switches applied when a session starts (see Permissions) |
| `maxParticipants` | number | Default 1000 |
| `createdAt` | Date | |

## ClassMember

Who belongs to a class and in what role. One document per (class, user).

| Field | Type | Notes |
|---|---|---|
| `classId` | ObjectId → Class | |
| `userId` | ObjectId → User | |
| `role` | `'host' \| 'cohost' \| 'student'` | |
| `joinedAt` | Date | |

Index: `{ classId: 1, userId: 1 } unique`.

## ClassSession

One live meeting of a class. Attendance and chat belong here.

| Field | Type | Notes |
|---|---|---|
| `classId` | ObjectId → Class | |
| `openedAt` | Date | When the lobby opened (first person arrived). Attendance counts from each student's join, including lobby time. |
| `startedBy` | ObjectId → User \| null | Set when the host starts |
| `startedAt` | Date \| null | Host pressed Start; media and chat become available |
| `endedAt` | Date \| null | Attendance counting stops here |
| `status` | `'waiting' \| 'live' \| 'ended' \| 'cancelled'` | `waiting` = lobby open, host not started. `cancelled` = host never started (see Attendance §5.6). |
| `open` | boolean | `true` while waiting or live. Backs the partial unique index (one open session per class); portable across MongoDB versions, unlike filtering on `status: {$in}`. *(Phase 2)* |
| `endedReason` | `'host_ended' \| 'not_started_timeout' \| null` | Why it closed |
| `locked` | boolean | No new joins when true |
| `permissions` | object | Current room-wide switches: `{ studentVideo, studentAudio, studentScreen, studentChat, slowModeSeconds }` |
| `peakParticipants` | number | |

Index: `{ classId: 1, status: 1 }`, `{ status: 1, openedAt: 1 }` (lobby sweeper), plus a partial unique index on `{ classId: 1 }` where `open: true`, ensuring **only one `waiting` or `live` session per class**.

## PermissionGrant

Per-student overrides on top of the room-wide switches.

| Field | Type | Notes |
|---|---|---|
| `sessionId` | ObjectId → ClassSession | |
| `userId` | ObjectId → User | |
| `audio` / `video` / `screen` | `'allow' \| 'deny' \| null` | `null` = follow room-wide switch |
| `grantedBy` | ObjectId → User | |
| `updatedAt` | Date | |

Index: `{ sessionId: 1, userId: 1 } unique`.

## AttendanceSegment

One continuous stretch of presence. Opened on join, closed on leave / timeout / session end. See [Attendance](05-ATTENDANCE.md).

| Field | Type | Notes |
|---|---|---|
| `sessionId` | ObjectId | |
| `userId` | ObjectId | |
| `startedAt` | Date | |
| `endedAt` | Date \| null | `null` while open |
| `endReason` | `'leave' \| 'disconnect' \| 'timeout' \| 'removed' \| 'session_end'` | |

Indexes: `{ sessionId: 1, userId: 1, startedAt: 1 }`, partial unique `{ sessionId: 1, userId: 1 }` where `endedAt: null`, which guarantees **at most one open segment per student**.

## AttendanceRecord

The running total per student per session. This is what the host sees and exports.

| Field | Type | Notes |
|---|---|---|
| `sessionId` | ObjectId | |
| `userId` | ObjectId | |
| `firstJoinedAt` | Date | |
| `lastLeftAt` | Date \| null | |
| `totalSeconds` | number | Sum of **closed** segments |
| `openSince` | Date \| null | Start of the current open segment; live total = `totalSeconds + (now - openSince)` |
| `activeConnections` | number | Open sockets for this user in this session (multi-tab handling) |
| `lastHeartbeatAt` | Date | |
| `joinCount` | number | Number of segments (1 = never left) |
| snapshot: `fullName`, `matricNumber`, `department` | string | Copied at first join so exports stay correct even if a profile changes later |

Indexes: `{ sessionId: 1, userId: 1 } unique`, `{ sessionId: 1, openSince: 1, lastHeartbeatAt: 1 }` (for the timeout sweeper).

## Message

| Field | Type | Notes |
|---|---|---|
| `sessionId` | ObjectId | |
| `userId` | ObjectId | |
| `senderName` | string | Snapshot |
| `text` | string, max 500 | |
| `deletedBy` | ObjectId \| null | Soft delete by host/co-host |
| `createdAt` | Date | |

Index: `{ sessionId: 1, createdAt: -1 }` for paged history.

## Media state (not in MongoDB)

Live Cloudflare session IDs and published track names change constantly and are only meaningful while a session is live. They are held **in memory** in the backend (and in Redis once there is more than one backend instance), keyed by `sessionId → userId → { cfSessionId, tracks[] }`.
