# 6. API & Realtime Events

All REST endpoints are under `/api`, JSON in/out, validated with **zod**, authenticated with a JWT (`Authorization: Bearer <token>`) unless marked public.

Response envelope (same as ConnectUS):

```json
{ "success": true, "data": { } }
{ "success": false, "message": "Human-readable", "code": "MACHINE_CODE" }
```

## 6.1 REST

### System
| Method | Path | Notes |
|---|---|---|
| GET | `/health` *(public)* | `{ service, timestamp, turnConfigured, cloudflareTurn, sfuConfigured }`. `cloudflareTurn` is the last real Cloudflare outcome: `unconfigured \| unchecked \| ok \| rejected \| unreachable`. Not rate limited. |

### Auth
| Method | Path | Body / notes |
|---|---|---|
| POST | `/auth/register` *(public)* | `fullName, email, password, matricNumber, department` → `400 INVALID_MATRIC` / `INVALID_DEPARTMENT`, `409 MATRIC_TAKEN` / `EMAIL_TAKEN` |
| POST | `/auth/login` *(public)* | `identifier` (email or matric, any case), `password` |
| GET | `/auth/me` | Current user |
| GET | `/institution` *(public)* | Hardcoded department list + matric pattern/example for the sign-up form |

### Classes
| Method | Path | Notes |
|---|---|---|
| POST | `/classes` | Create (any user; creator becomes host). Returns `joinCode`. |
| GET | `/classes` | Classes I host or belong to |
| GET | `/classes/:joinCode` | Class details + live session if any |
| POST | `/classes/:id/join` | Become a member (student) |
| PUT | `/classes/:id/cohosts/:userId` | Host appoints a co-host |
| DELETE | `/classes/:id/cohosts/:userId` | Host removes a co-host |

### Sessions
| Method | Path | Notes |
|---|---|---|
| POST | `/classes/:id/lobby` | Any member opens/enters the lobby. Creates a `waiting` session if none exists; attendance starts counting. |
| POST | `/classes/:id/sessions` | Host starts the session (`waiting` → `live`, or creates one) → `409` if already live |
| POST | `/sessions/:id/end` | Host ends it; closes all attendance |
| GET | `/sessions/:id/attendance` | Host/co-host: live totals. Student: own record. |
| GET | `/sessions/:id/attendance.csv` | Host/co-host: CSV export |
| GET | `/sessions/:id/messages?before=<ts>` | Chat history, paged |

### Media (proxy to Cloudflare Realtime SFU)
| Method | Path | Notes |
|---|---|---|
| GET | `/webrtc/ice` | TURN/STUN ICE servers (reused from ConnectUS) |
| POST | `/sessions/:id/media/session` | Create the caller's Cloudflare session |
| POST | `/sessions/:id/media/push` | `{ sdpOffer, tracks: [{ kind, trackName }] }` → **permission check** → Cloudflare. `403 MEDIA_NOT_PERMITTED` if denied. |
| POST | `/sessions/:id/media/pull` | `{ tracks: [{ userId, trackName }] }` → Cloudflare offer |
| PUT | `/sessions/:id/media/renegotiate` | `{ sdpAnswer }` |
| POST | `/sessions/:id/media/close` | Caller stops their own tracks |

## 6.2 Socket.IO events

The connection is authenticated in middleware with the same JWT (ConnectUS pattern). Each live session is a Socket.IO room `session:<id>`. Host-only broadcasts use `session:<id>:staff`.

### Client → server
| Event | Payload | Who |
|---|---|---|
| `session:join` | `{ sessionId }` → ack `{ ok, state: { session, you, participants, count } }` or `{ ok: false, code }` (`NOT_A_MEMBER`, `SESSION_NOT_FOUND`, `SESSION_NOT_OPEN`, `ROOM_LOCKED`, `ROOM_FULL`). Clients re-send it on every reconnect. | Members. Locked rooms still readmit anyone already in this session. *(Phase 2)* |
| `session:leave` | `{ sessionId }` | Anyone |
| `presence:heartbeat` | `{ sessionId }` every 20 s | Anyone |
| `chat:send` | `{ sessionId, text }` | Rate-limited; checks `studentChat`, slow mode |
| `chat:delete` | `{ messageId }` | Host/co-host |
| `hand:raise` / `hand:lower` | `{ sessionId }` | Student |
| `perm:set-room` | `{ sessionId, patch: { studentAudio?, studentVideo?, ... } }` | Host/co-host |
| `perm:grant` | `{ sessionId, userId, audio?, video?, screen? }` | Host/co-host |
| `participant:mute` | `{ sessionId, userId }` | Host/co-host |
| `participant:remove` | `{ sessionId, userId }` | Host/co-host |
| `session:lock` | `{ sessionId, locked }` → ack `{ ok, locked }`; broadcasts `session:updated { locked }` | Host/co-host (role re-checked in DB) *(Phase 2)* |
| `media:published` | `{ sessionId, trackName, kind }` | After a successful push |

### Server → client
| Event | Payload |
|---|---|
| `session:state` | Full snapshot on join: permissions, published tracks, participant count, raised hands (staff), lock state |
| `participants:delta` | `{ joined: Participant[], left: userId[], updated: Participant[], count }`. **Batched**: at most one per second per session, so 500 arrivals at 9:00 become a handful of messages. A join and leave inside one window cancel out. `updated` carries role changes (e.g. promoted to co-host). *(Implemented Phase 2.)* |
| `class:role` | `{ role }`: sent to a user on all their tabs when the host changes their role. *(Phase 2)* |
| `session:hello` | `{ userId, fullName }`: sent on connect; the identity the server resolved from the token. *(Phase 0)* |
| `perm:room-updated` | New room-wide switches |
| `perm:you` | Your effective permissions changed |
| `media:track-added` / `media:track-removed` | `{ userId, trackName, kind }`: subscribe/unsubscribe |
| `media:force-stop` | `{ kinds: ['audio'] }`: stop your local tracks now |
| `chat:message` / `chat:deleted` | |
| `hand:queue` | Raised-hand list (staff room only) |
| `session:removed` | You were removed |
| `session:ended` | Session over; client tears down media |

## 6.3 Error codes

`UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`, `INVALID_MATRIC`, `INVALID_DEPARTMENT`, `EMAIL_TAKEN`, `MATRIC_TAKEN`, `INVALID_CREDENTIALS`, `CLASS_NOT_FOUND`, `SESSION_NOT_FOUND`, `SESSION_NOT_OPEN`, `SESSION_ALREADY_LIVE`, `NOT_A_MEMBER`, `ROOM_LOCKED`, `ROOM_FULL`, `REMOVED_FROM_SESSION`, `MEDIA_NOT_PERMITTED`, `CHAT_DISABLED`, `RATE_LIMITED`, `SFU_UNAVAILABLE`.

## 6.4 Implemented in Phases 3–6 (summary of what the code actually does)

**REST additions**
| Method | Path | Notes |
|---|---|---|
| GET | `/api/classes/:id/sessions` | Members: sessions of a class, newest first |
| GET | `/api/sessions/:id/attendance` | Staff: all rows + `summary`; students: own row only. Rows: name, matric, department, role, first joined, last left, `inClass`, `totalSeconds`, `lobbySeconds`, `percent`, `joinCount` |
| GET | `/api/sessions/:id/attendance.csv[?detail=segments]` | Staff: CSV (UTF-8 BOM; formula-injection safe). `detail=segments` = every join/leave with reason |
| GET | `/api/sessions/:id/attendance.xlsx` | Staff: Excel workbook (Summary, All students, one table per department; full department names, sorted by department) |
| GET | `/api/sessions/:id/messages?before=&limit=` | Members: chat history, pages of ≤100 |
| POST | `/api/sessions/:id/media/session` | In-room: create the caller's Cloudflare session (no request body is sent to Cloudflare) |
| POST | `/api/sessions/:id/media/push` | `{ sessionDescription(offer), tracks:[{mid, kind}] }`. Permission-gated; SDP m-line must match the claimed kind; server names the tracks |
| POST | `/api/sessions/:id/media/pull` | `{ tracks:[{trackName}] }` → Cloudflare's offer + `{mid, trackName, userId, kind}` per track |
| PUT | `/api/sessions/:id/media/renegotiate` | `{ sessionDescription(answer) }` |
| POST | `/api/sessions/:id/media/close` | `{ mids }`: caller stops own published or pulled tracks |

**Socket additions**
| Direction | Event | Payload |
|---|---|---|
| C→S | `chat:send` | `{ sessionId, text }` → ack `{ ok, message }` or `CHAT_DISABLED` / `SLOW_MODE` / `RATE_LIMITED` (with `retryAfterMs`) |
| C→S | `chat:delete` | `{ messageId }` (staff) |
| C→S | `perm:set-room` | `{ sessionId, patch }` (staff); revoked media is force-stopped |
| C→S | `perm:grant` | `{ sessionId, userId, audio?, video?, screen? }` values `allow` / `deny` / `null` (staff). `audio: allow` also lowers that student's hand |
| C→S | `participant:mute` / `participant:remove` / `participant:readmit` | `{ sessionId, userId }` (staff; co-hosts cannot act on the host or other co-hosts) |
| C→S | `hand:raise` / `hand:lower` | `{ sessionId, userId? }` (lowering someone else's hand is staff-only) |
| S→C | `chat:message` / `chat:deleted` | message view / `{ messageId }` |
| S→C | `perm:room-updated` / `perm:you` / `perm:grants` | room switches / your grant / (staff) someone's grant |
| S→C | `hand:queue` (staff) / `hand:you` | raised hands / your hand state |
| S→C | `media:track-added` / `media:track-removed` | `{ userId, kind, trackName }` |
| S→C | `media:force-stop` | `{ sessionId, kinds, reason: 'permission' \| 'muted' }` |
| S→C | `session:removed` | you were removed |

**Limits:** each connection may send a burst of 30 events, then 10/s; extra events are answered with `RATE_LIMITED` and dropped. Socket messages are capped at 64 KB.
