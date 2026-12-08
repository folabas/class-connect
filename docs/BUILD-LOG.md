# Build Log

A running, step-by-step record of how ClassConnect was built. **Every step gets an entry**, newest at the bottom.

## Entry template

```markdown
### Step N: <short title>
**Date:** YYYY-MM-DD · **Phase:** <0–8>

**What:** what was done, in plain words.
**Why:** the reason / requirement it serves (link PRD R-number or ADR).
**Files:** created / changed files.
**Commands:** anything run (installs, scripts, migrations).
**How verified:** tests run, manual checks, screenshots, results.
**Notes / problems:** surprises, workarounds, follow-ups.
```

---

### Step 1: Requirements gathering and stack review
**Date:** 2026-12-04 · **Phase:** Planning

**What:** Captured requirements: online classes, host/co-host control, screen share, 500+ per room, audio/video, chat, automatic cumulative attendance, sign-up with name/department/matric number. Reviewed the existing ConnectUS project for reusable parts.
**Why:** Starting point for the project.
**Findings:**
- ConnectUS stack: Next.js 16 / React 19 / Tailwind 4 / shadcn; Express 5 / TypeScript / Mongoose 9 / Socket.IO 4 / JWT / zod.
- TURN: **Cloudflare Realtime TURN** is configured (`CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_API_TOKEN`), served by `backend/src/services/cloudflareTurn.ts` and `GET /api/webrtc/ice`.
- WebSockets: **Socket.IO on our own Express server** (not Cloudflare).
- Media topology: **peer-to-peer mesh**, rooms capped at 10 (`Room.maxParticipants max: 10`), so it cannot reach 500.
**Files:** none (review only).
**How verified:** read source in `Documents/ConnectUS`.

### Step 2: Scope clarification: students mostly without video
**Date:** 2026-12-04 · **Phase:** Planning

**What:** Students will normally not turn on video; the host controls whether student video (and audio/screen) is allowed for everyone.
**Why:** Changes cost and default permissions. SFU is still required because host audio + screen must reach 500 people. See ADR-001, ADR-003.
**Files:** none.

### Step 3: Project documentation written
**Date:** 2026-12-04 · **Phase:** Planning

**What:** Wrote the full planning documentation before any code.
**Files:**
- `README.md`
- `docs/01-PRD.md`, `docs/02-ARCHITECTURE.md`, `docs/03-DATA-MODEL.md`, `docs/04-PERMISSIONS.md`, `docs/05-ATTENDANCE.md`, `docs/06-API-AND-EVENTS.md`, `docs/07-COST-AND-SCALING.md`, `docs/08-BUILD-PLAN.md`, `docs/09-DECISIONS.md`, `docs/BUILD-LOG.md`
**How verified:** review by project owner (pending).
**Notes:** Open questions listed in PRD §1.6 need answers before Phase 1.

### Step 4: Open questions answered, docs updated
**Date:** 2026-12-04 · **Phase:** Planning

**What:** Owner's answers recorded:
1. Any user can create classes; one sign-up path; no admin.
2. Departments: hardcoded list (placeholders until the real list arrives).
3. Matric format: `LCU/UG/23/25792`; year and last-number length vary; "something else" also varies (unclear which part).
4. No Present/Absent status in the export.
5. Lobby time **counts** towards attendance.
6. Name stays ClassConnect.
**Why:** Needed before Phase 1 (accounts) and Phase 6 (attendance). See ADR-006, ADR-007.
**Files:** `docs/01-PRD.md` (§1.6 decisions, §1.7 matric format, §1.8 still open), `docs/03-DATA-MODEL.md` (User, institution config, session states), `docs/05-ATTENDANCE.md` (lobby counting, % rule, export columns), `docs/06-API-AND-EVENTS.md` (`/institution`, `/lobby`, new error codes), `docs/08-BUILD-PLAN.md`, `docs/09-DECISIONS.md`.
**How verified:** grep for stale references (admin, threshold, Department model) across docs.
**Notes / problems:** Still open: which other part of the matric number varies; the real department list. Matric pattern kept lenient (`^LCU/[A-Z]{2,4}/\d{2}/\d{3,6}$`) until confirmed.

### Step 5: Class summary text added as a later phase
**Date:** 2026-12-04 · **Phase:** Planning

**What:** Owner asked for a written summary of the whole class, explicitly for much later. Added as **Phase 9 (later)**: capture host audio from the SFU → speech-to-text transcript → LLM summary (with chat log) → stored per session, editable by host before sharing.
**Why:** Owner request. Not part of v1.
**Files:** `docs/01-PRD.md` (out-of-scope list now points to Phase 9), `docs/08-BUILD-PLAN.md` (Phase 9 section with flow, open decisions, done-criteria).
**How verified:** links between PRD and build plan checked.
**Notes / problems:** Depends on server-side audio capture, which is the same plumbing as recording, so build it with or after recording. Provider choice, consent banner, and transcript retention are decided at that phase.

---

## Phase 0: Project setup

### Step 6: Workspace scaffold
**Date:** 2026-12-04 · **Phase:** 0

**What:** Created an npm-workspaces monorepo with `backend/` (Express API) and `frontend/` (Next.js). Root scripts: `dev:backend`, `dev:frontend`, `build`, `test`, `lint`.
**Why:** Build plan Phase 0; ADR-005 (same stack as ConnectUS, npm not pnpm).
**Files:** `package.json`, `.gitignore`, `backend/package.json`, `frontend/package.json`.
**How verified:** `npm install` (see Step 10).

### Step 7: Backend foundation ported from ConnectUS
**Date:** 2026-12-04 · **Phase:** 0

**What:**
- Copied unchanged: `services/cloudflareTurn.ts`, `controllers/webrtcController.ts`, `routes/webrtcRoutes.ts`, `middleware/rateLimit.ts`, `tsconfig.json`, `nodemon.json`, `vitest.config.mts`.
- Rewritten/trimmed: `config/env.ts` (dropped Mux and email; added `CLOUDFLARE_SFU_APP_ID` / `CLOUDFLARE_SFU_APP_TOKEN` for Phase 3; blank values treated as unset), `config/database.ts` (no fallback URI), `utils/jwt.ts` (uses the validated secret; ConnectUS had a hardcoded fallback secret), `middleware/auth.ts`, `sockets/index.ts` (JWT handshake auth + per-user channel + `session:hello` only), `app.ts` (health + webrtc routes only), `server.ts`.
- New minimal `models/User.ts` (email, password, fullName) so auth works end to end. Phase 1 adds matric number and department.
- `env.example` documents every variable. Local `.env` created with a **new** JWT secret, a separate `classconnect` database, and the Cloudflare TURN key copied from ConnectUS. Values were not printed.
**Why:** Phase 0 "copy proven modules".
**Files:** `backend/src/**`, `backend/env.example`, `backend/.env` (git-ignored).
**How verified:** `npm run typecheck -w backend` clean; `npm run build -w backend` produces `dist/`.

### Step 8: Backend tests
**Date:** 2026-12-04 · **Phase:** 0

**What:** Ported `tests/setup.ts` (uses `classconnect_test` database and strips real Cloudflare keys so tests never call Cloudflare), `tests/helpers.ts` (`createTestUser` creates the user directly until the register endpoint exists), `cloudflare-turn.test.ts` and `webrtc.test.ts` from ConnectUS. Added `health.test.ts` and `sockets.test.ts` (no token, forged token, valid token, deleted user).
**Problems:** (1) The new socket "valid token" test failed at first: the server emits `session:hello` on connect, before the test attached its listener. Fixed by attaching the listener before connecting. (2) `webrtc.test.ts` re-imports the app after `vi.resetModules()`, which would re-register the mongoose `User` model and throw; `User.ts` now reuses an existing compiled model.
**How verified:** `npm test`: 4 files, 26 tests pass (27 after Step 11).

### Step 9: Frontend scaffold
**Date:** 2026-12-04 · **Phase:** 0

**What:** Next.js 16 / React 19 / Tailwind 4 app. Copied configs (`next.config.ts` with React Compiler, `postcss`, `eslint`, `tsconfig`) and shadcn primitives (`button`, `card`, `input`, `label`, `utils`) from ConnectUS. `globals.css` copied **without** the ConnectUS movie-theme brand palette. `lib/api.ts` (API base URL + envelope helper). Placeholder home page shows live system status from `/api/health`.
**Files:** `frontend/**`, `frontend/.env.example`, `frontend/.env.local` (git-ignored).
**How verified:** `npm run typecheck -w frontend` and `npm run lint` clean; page rendered in browser (Step 11).

### Step 10: Dependency install problems
**Date:** 2026-12-04 · **Phase:** 0

**What happened:** `npm install` crashed with `Cannot read properties of null (reading 'edgesOut')`, an npm 10 resolver bug. The cause was vitest → latest **vite 8**, whose optional peer `@vitejs/devtools` chain points back to `vitest@*`, creating a peer loop npm cannot resolve inside a workspace.
**Fix:** Root `overrides`: `"vite": "^7.0.0"` (vitest 4 supports vite 6–8). A clean install (deleting `node_modules` and the lockfile) was needed after changing overrides; an in-place reinstall hit the same crash.
**Security:** `npm audit` flagged vitest ≤ 4.1.11 (mocker advisories), so vitest is bumped to `^4.1.12`. `ws` < 8.23 is nested under socket.io-client, so a root override sets `"ws": "^8.23.0"`. **Remaining:** 2 moderate advisories in `minimatch` under **nodemon** (dev-only file watcher, never shipped). Accepted for now; revisit when nodemon releases a fix.
**Files:** `package.json` (overrides), `backend/package.json`, `package-lock.json`.

### Step 11: Boot, verify, and TURN status reporting
**Date:** 2026-12-04 · **Phase:** 0

**What:** Added `classconnect-api` (port 5000) and `classconnect-web` (port 3000) to the session launch config (`Documents/.claude/launch.json`) and booted both.
**Results:**
- API boots, connects to local MongoDB, `GET /api/health` → 200.
- `GET /api/webrtc/ice` → 401 without token, 200 with token.
- **Finding:** the Cloudflare TURN key copied from ConnectUS is **rejected by Cloudflare (HTTP 404)**. The key ID is well formed, so it has most likely been deleted or rotated in the Cloudflare dashboard. ConnectUS uses the same key, so **ConnectUS is currently STUN-only too**. The API falls back to STUN, as designed.
- The health check said "TURN configured" because it only checked that the keys were present. That is how a dead key went unnoticed.
**Fix:** `cloudflareTurn.ts` now records the outcome of the last Cloudflare call (`ok` / `rejected` / `unreachable`). `/api/health` exposes it as `cloudflareTurn`, the server checks once at boot and logs the result, and the home page shows "Key rejected by Cloudflare". New test covers the status transitions.
**How verified:** 27/27 tests pass; typecheck + lint clean; home page shows API Online / TURN "Key rejected by Cloudflare" / SFU "Not configured yet (Phase 3)".
**Owner actions needed:**
1. Cloudflare dashboard → Realtime → TURN → create a new TURN key, then put its ID and token in `backend/.env` (and ConnectUS's `.env` if that app is still used).
2. Before Phase 3: Cloudflare dashboard → Realtime → SFU → create an application, then set `CLOUDFLARE_SFU_APP_ID` / `CLOUDFLARE_SFU_APP_TOKEN`.

**Phase 0 status:** Done, except the owner actions above. Both apps boot, the endpoints respond, and the tests are green.

### Step 12: Confirmed ClassConnect is independent of ConnectUS
**Date:** 2026-12-04 · **Phase:** 0

**What:** Owner asked that ClassConnect have its own backend, not use the ConnectUS one. Checked and confirmed:
- No imports, paths, symlinks or shared packages pointing at ConnectUS. ClassConnect has its own `node_modules`, its own backend process (port 5000) and its own database (`classconnect`, tests in `classconnect_test`).
- The reused modules are **copies**, now owned by this repo. Changes in ConnectUS do not affect ClassConnect, and the reverse is also true.
- Removed leftover "ported from ConnectUS" code comments, and fixed a comment pointing at a ConnectUS-only doc (`LAUNCH_CHECKLIST.md` → `docs/07-COST-AND-SCALING.md`).
- The one shared thing is the **Cloudflare TURN key value** in `.env` (rejected by Cloudflare anyway, see Step 11). The owner should create a **separate TURN key for ClassConnect** so the two apps never share credentials or usage.
**Files:** comments in `backend/src/config/env.ts`, `services/cloudflareTurn.ts`, `sockets/index.ts`, `utils/jwt.ts`, `tests/helpers.ts`.
**How verified:** grep finds no ConnectUS references in code; typecheck clean; 27/27 tests pass.

---

## Phase 1: Accounts

### Step 13: Institution config and full User model
**Date:** 2026-12-04 · **Phase:** 1

**What:**
- `backend/src/config/institution.ts`: hardcoded department list (**8 placeholder departments**, to be replaced), matric pattern `^LCU/[A-Z]{2,4}/\d{2}/\d{3,6}$`, example `LCU/UG/23/25792`, and `normalizeMatric()` (trim, upper-case, remove spaces around slashes, so `lcu / ug/23/ 25792` → `LCU/UG/23/25792`).
- `User` model: `fullName`, `email` (unique, lower-case), `password` (bcrypt, cost 12, min 8 chars, never selected by default), `matricNumber` (required, **unique**, normalised by a schema setter so no write path can store a different case), `department` (must be a known code). No account type: anyone can host (ADR-006). `toPublicUser()` defines the only fields sent to clients.
**Why:** PRD R1–R3, R2a; decisions in PRD §1.6–1.7.
**Files:** `backend/src/config/institution.ts`, `backend/src/models/User.ts`.

### Step 14: Auth endpoints
**Date:** 2026-12-04 · **Phase:** 1

**What:**
- `GET /api/institution`: departments + matric pattern/example for the sign-up form.
- `POST /api/auth/register`: zod validation with per-field messages (`fields` in the error body), then `INVALID_MATRIC`, `INVALID_DEPARTMENT`, `MATRIC_TAKEN`, `EMAIL_TAKEN`. A friendly pre-check runs first, but the **unique index is the real guarantee**: a duplicate-key error from two simultaneous sign-ups maps to the same 409.
- `POST /api/auth/login`: `identifier` is an email if it contains `@`, otherwise a matric number (normalised). Wrong password and unknown account return the **same** `INVALID_CREDENTIALS` message, so the form can't be used to find out which matric numbers are registered.
- `GET /api/auth/me`: current profile.
- Register/login are behind the auth rate limiter (10 per 15 min per IP in production). Rate-limit responses now carry `code: 'RATE_LIMITED'`.
- `utils/http.ts`: shared `sendError` / `sendData` / `zodFieldErrors`.
**Files:** `backend/src/controllers/authController.ts`, `routes/authRoutes.ts`, `utils/http.ts`, `middleware/rateLimit.ts`, `app.ts`.

### Step 15: Backend tests for Phase 1
**Date:** 2026-12-04 · **Phase:** 1

**What:** `tests/auth.test.ts` (25 tests) covers every Phase 1 done-criterion: lower-case matric accepted and stored upper-case; spacing/PG/6-digit variants accepted; 6 malformed formats rejected with `INVALID_MATRIC`; unknown department; missing fields; short password; duplicate matric/email in a different case; **two simultaneous sign-ups with one matric → exactly one 201 and one 409**; login by email (any case) and by lower-case matric; identical response for wrong password vs unknown account; `/me`; and the rate limiter blocking the 11th login attempt. Helpers now create users with valid matric numbers (`signupBody`, `nextMatric`, `registerUser`).
**How verified:** `npm test`: 5 files, **52 tests pass**.

### Step 16: Frontend sign-up, login and account pages
**Date:** 2026-12-04 · **Phase:** 1

**What:**
- `AuthProvider`: keeps the token in `localStorage`; on load it trusts the token only after `/api/auth/me` accepts it, forgets it on 401, and keeps it on a network error.
- `/auth`: Sign in (email or matric) and Create account. The department dropdown is loaded from `/api/institution`. Live matric hints ("Should look like LCU/UG/23/25792", "Will be saved as LCU/UG/23/99001"). Server field errors are shown under each input with `aria-invalid`.
- `/account`: profile as it will appear on attendance records, plus sign out. It becomes the class dashboard in Phase 2.
- `NativeSelect` UI component (native `<select>` for good mobile/screen-reader behaviour); `lib/api.ts` gained `ApiError` (status, code, fields) and shared types.
**Files:** `frontend/src/providers/AuthProvider.tsx`, `app/auth/page.tsx`, `app/account/page.tsx`, `app/page.tsx`, `app/layout.tsx`, `components/ui/native-select.tsx`, `lib/api.ts`.

### Step 17: Browser verification
**Date:** 2026-12-04 · **Phase:** 1

**What was tested** (local dev app, throwaway account):
1. Typing `CSC/2021/001` shows the live hint; submitting gets the server's `INVALID_MATRIC` message under the field (HTTP 400).
2. Typing `lcu/ug/23/99001` shows "Will be saved as LCU/UG/23/99001"; submit returns 201 and redirects to `/account` with the correct name, matric (upper case), department name and email.
3. Reloading `/account` keeps the session.
4. Sign out returns to `/auth`; logging in with the lower-case matric works and shows "Welcome back".
**Bug found and fixed:** switching Sign in → Create account logged React's "uncontrolled input to be controlled" error, because React reused the login password `<input>` as the controlled matric `<input>`. Fixed by giving each form its own `key` so it remounts; re-tested and the error is gone.
**Cleanup:** test account deleted from the dev database.
**How verified:** typecheck + lint clean; 52/52 backend tests; manual flow above.

**Phase 1 status:** Done. Still open: the real department list, and which other part of the matric number varies (PRD §1.8). Both are config-only changes in `institution.ts`.

---

## Phase 2: Classes & sessions

### Step 18: Class, membership and session models
**Date:** 2026-12-04 · **Phase:** 2

**What:**
- `Class`: title, course code, host, **6-character join code** (alphabet without look-alikes 0/O, 1/I/L or vowels, so codes are easy to read aloud and can't spell words; ~480 million combinations, collisions retried), default room permissions (all student media **off**, chat on), max participants (default 1000).
- `ClassMember`: one row per (class, user) with role `host | cohost | student`; unique index.
- `ClassSession`: `waiting → live → ended`, or `waiting → cancelled`. A boolean `open` field backs a **partial unique index (one open session per class)**. Filtering a partial index on `status: {$in: [...]}` is not portable across MongoDB versions, so a plain boolean is used.
**Why:** Build plan Phase 2; data model doc; ADR-007 (lobby sessions).
**Files:** `backend/src/models/Class.ts`, `ClassMember.ts`, `ClassSession.ts`, `services/joinCode.ts`.

### Step 19: Realtime presence and session lifecycle
**Date:** 2026-12-04 · **Phase:** 2

**What:**
- `services/presence.ts`: in-memory "who is in each session". One entry per user with a set of their sockets, so **two tabs/devices count once**. Joins/leaves are **batched and flushed at most once per second** as a single `participants:delta`: 500 arrivals at 9:00 would otherwise mean about 125,000 messages. A join and leave inside one window cancel out. Tracks who has ever joined, so a **locked room still readmits a returning student** (moves onto attendance records in Phase 6).
- `services/sessionService.ts`: `openLobby` (any member), `startSession` (host; turns the waiting lobby live atomically, or creates a live session), `endSession`, `cancelStaleLobbies` (waiting > 3 h → cancelled) plus a 5-minute sweeper started from `server.ts`. Races are settled by the unique index, not read-then-write checks.
- `services/realtime.ts` holds `io` + presence per app instance and records each session's **peak participant count**. `services/rooms.ts` holds the room names in one place.
- `utils/errors.ts` `AppError(status, code, message)` is mapped by the Express error handler and by socket acks. Malformed JSON bodies now return 400 `VALIDATION_ERROR`.
**Files:** `backend/src/services/{presence,realtime,rooms,sessionService}.ts`, `utils/errors.ts`, `utils/http.ts`, `app.ts`, `server.ts`.

### Step 20: REST endpoints and socket events
**Date:** 2026-12-04 · **Phase:** 2

**What:**
- REST: `POST/GET /api/classes`, `GET /api/classes/:joinCode` (works for non-members: what a join link shows), `POST /:joinCode/join` (idempotent), `GET /:id/members` (staff; includes matric numbers), `PUT/DELETE /:id/cohosts/:userId` (host only; never demotes the host), `POST /:id/lobby`, `POST /:id/sessions` (start), `GET /api/sessions/:id`, `POST /api/sessions/:id/end`.
- Sockets: `session:join` (membership, open, lock, capacity checks; returns full room state), `session:leave`, `session:lock` (staff, role re-checked in DB), `disconnect` cleanup. Server events: `participants:delta`, `session:updated` (start/lock), `session:ended` (then everyone is removed from the room), `class:role`.
- Co-host changes apply live: the person's role updates in everyone's list and their sockets join or leave the staff room immediately.
**Doc change:** the separate `participant:joined/left/count` events in the API doc are replaced by one batched `participants:delta`.
**Files:** `backend/src/controllers/{classController,sessionController}.ts`, `routes/classRoutes.ts`, `sockets/index.ts`.

### Step 21: Backend tests for Phase 2
**Date:** 2026-12-04 · **Phase:** 2

**What:** `tests/classes.test.ts` (19) and `tests/room.test.ts` (11). They cover: create/join/list; unknown code; co-host rules (only host, only members, host can't be demoted); members list is staff-only; lobby reuse; **6 people opening the lobby at once → exactly one session**; start waiting → live keeps the same session id; double start → 409; students/co-hosts can't start or end; ended session refuses joins and a new lobby is a fresh session; stale lobbies cancelled but live sessions untouched. Realtime: join state; joins and leaves reach people already inside; **8 simultaneous arrivals delivered in fewer than 8 messages**; two tabs count once and "left" is announced only when the last tab closes; lock refuses newcomers but readmits a returning student; a student can't lock; start reaches the lobby; end reaches everyone and empties presence; peak participants recorded; co-host promotion reaches the room and grants lock rights.
**How verified:** `npm test`: 7 files, **82 tests pass**. Typecheck clean.

### Step 22: Frontend: dashboard, class page, live room
**Date:** 2026-12-04 · **Phase:** 2

**What:**
- `/classes`: your classes with role and live badges (re-polls every 15 s), join by code, create class.
- `/class/[code]`: works as the share link. Non-members get "Join class"; students get "Enter lobby" / "Enter class"; the host gets "Start class", the join code with a copy-link button, and a members list with Make co-host / Remove co-host.
- `/class/[code]/room/[sessionId]`: status badge (Waiting for host / Live / Locked) with a live timer; participant list using a hand-written **virtual list** (renders only visible rows, for 500+ people on phones); host/co-host Lock/Unlock; host Start and End (with confirm); "Reconnecting…" indicator, re-joining automatically on reconnect; end-of-class **summary** (start, end, length, most people at once).
- Signed-out visitors to a class link go to `/auth?next=…` and come back afterwards. The redirect only accepts same-site paths. After login, users land on `/classes`.
- New shared pieces: `RequireAuth`, `AppHeader`, `RoleBadge`/`StatusBadge`, `VirtualList`, `useClassRoom` (socket room state), `useResource` (fetch + poll + reload), `lib/socket.ts`.
**Problem:** the new React lint rule `set-state-in-effect` flagged three pages that called a loader from `useEffect`. Replaced with the `useResource` hook; lint clean.
**Files:** `frontend/src/app/classes/page.tsx`, `app/class/[code]/page.tsx`, `app/class/[code]/room/[sessionId]/page.tsx`, `components/*`, `hooks/*`, `lib/{api,socket}.ts`, `app/auth/page.tsx`, `app/account/page.tsx`.

### Step 23: Two-browser verification
**Date:** 2026-12-04 · **Phase:** 2

**Setup:** two throwaway accounts. Host on `http://localhost:3000`, student on `http://127.0.0.1:3000`; different origins keep separate sign-ins in one browser. Dev config: backend `ALLOWED_ORIGINS` now includes `http://127.0.0.1:3000`; `next.config.ts` has `allowedDevOrigins: ["127.0.0.1"]`.
**Flow tested:**
1. Host created "Data Structures" (`csc 301` saved as `CSC 301`), got join code D2RGWQ.
2. Signed-out student opened the class link → redirected to sign-in → signed in with a lower-case matric → returned to the class page → Join class → Enter lobby: "Waiting for host", 1 participant.
3. Host's class page showed "Students are waiting in the lobby" and both members with matric/department → Start class.
4. **Student's lobby switched to Live by itself (same session).** Both tabs listed both people (count 2), host labelled; only the host had Lock/End.
5. Student pressed Leave → host's list dropped to 1. Host locked → "Locked" shown to both → student re-entered and **was readmitted** (count 2).
6. Host ended the class → **both tabs showed the "Class ended" summary** (length, most people at once = 2). Reopening the old room link also shows the summary.
**Fixed during testing:** count label said "1 people" (now "1 person"); summary length "1:10" was ambiguous (now "1m 10s").
**Console:** no errors in either tab. **Cleanup:** test users, class, members and session deleted from the dev database.

**Phase 2 status:** Done. Done-criterion met: two browsers see each other join and leave a live session, and ending the session takes everyone to the summary.
**Before Phase 3:** create the Cloudflare Realtime **SFU application** and a new **TURN key** (Step 11); both are needed for audio and screen share.

---

## Phases 3–8 (built together on 2026-12-04)

The owner asked to build all remaining phases even though the Cloudflare keys would come later. Order of work: attendance → chat → permissions → media → UI → load test & hardening → deploy prep. Mid-way the owner added the keys to `backend/.env`. Later they asked **not to use the Cloudflare free tier**, then to keep any real test **small (5–10 people)**. All automated tests use a fake Cloudflare and never call the real one.

### Step 24: Phase 6, attendance (backend)
**What:** `AttendanceSegment` + `AttendanceRecord` models; `services/attendance.ts`. A segment opens on a person's **first** socket and closes on their **last**, so two tabs count once. Leave + rejoin adds a new segment and the total keeps growing. Lobby time counts; % uses taught time (host start → end), capped at 100%, with lobby minutes reported separately (ADR-007). A session end closes everyone at `endedAt`. Live totals, staff/own-row API, CSV export (formula-injection safe, UTF-8 BOM for Excel), and a join/leave detail CSV. A locked room now readmits returning students based on their attendance record, which survives a restart (previously an in-memory set).
**Key decision, liveness:** browsers throttle timers in background tabs to about once a minute, so an app-level heartbeat would time out students who switch to their notes. The server instead uses Socket.IO's own ping/pong, which keeps working in background tabs: every packet updates `lastSeenAt`. On a **ping timeout**, attendance closes at the last packet seen rather than at detection time. Present users' heartbeats are written once per 30 s per session. On boot, segments left open by a crash are closed at their last heartbeat. A sweeper closes stale records every 60 s.
**Tests:** `tests/attendance.test.ts` (14): exact-time leave/rejoin sums, race → one segment, never close before open, stale close at last heartbeat, restart recovery, lobby + % rules, two tabs, end-of-class closing, API visibility, CSV contents.

### Step 25: Phase 5, chat (backend)
**What:** `Message` model; `chat:send` (must be in the room, class must be live, `studentChat` switch, slow mode for students, token bucket of 3 burst / 1 per 2 s per person); `chat:delete` (staff soft-delete); the latest 50 messages included in the join state; paged history endpoint. Presence carries the sender's role, so a message costs one small read.
**Tests:** `tests/chat.test.ts` (8).

### Step 26: Phase 4, permissions and host controls (backend)
**What:** `PermissionGrant` model; `services/permissions.ts` (one `canPublish` rule used everywhere); `perm:set-room`, `perm:grant` ("allow to speak" also lowers the hand), `participant:mute`, `participant:remove` (out immediately, attendance closed with reason `removed`, refused on rejoin) and `readmit`; raised-hand queue visible to staff only. Revocations force-stop the affected media (Step 27). Socket handlers split into `sockets/session.ts`, `chat.ts`, `moderation.ts`; room bookkeeping lives in `services/roomService.ts`, so leave, disconnect, removal and class end all do the same cleanup.
**Tests:** `tests/moderation.test.ts` (11).

### Step 27: Phase 3, media via Cloudflare Realtime SFU (backend)
**What:** `services/cloudflareSfu.ts` (sessions/new, tracks/new, renegotiate, tracks/close; app token server-side only) and `services/media.ts` (registry of who publishes what; the gate). Publishing checks permission **before** calling Cloudflare. It also checks the SDP: a track claimed as "audio" must be an audio m-line, so a camera can't be smuggled in under a microphone permission. Camera vs screen share cannot be told apart from SDP; that limitation is documented. Track names are generated by the server, and one track per kind per person (republishing replaces). Revocation calls `tracks/close` with `force: true` on the publisher's own Cloudflare session, tells everyone to drop the track, and tells the owner to stop their device. Leaving the room takes a person's tracks down.
**Tests:** `tests/media.test.ts` (11), against a fake Cloudflare that intercepts only `rtc.live.cloudflare.com` and lets every other request through.
**Bug found against the real API:** with the keys present, one real `sessions/new` call returned `400 decoding_error`. Cloudflare rejects an empty JSON body `{}`, and the fake had accepted it. Fixed (no body is sent), and the fake now rejects `{}` the same way. Verified with the real API: HTTP 201 + session id. Total real Cloudflare usage for this check: 3 empty sessions with no media, so no bandwidth.

### Step 28: Room UI for Phases 3–6 (frontend)
**What:**
- `useClassRoom` now tracks permissions, grants, hands, chat and published tracks.
- New `useClassMedia`: one RTCPeerConnection to Cloudflare with ICE from `/api/webrtc/ice`; every SDP exchange runs through a single queue. It subscribes to all audio, screen shares and staff cameras, and only to the student cameras on the visible gallery page (12 per page). Bitrate caps: screen ~1 Mbps at ≤15 fps (`contentHint: detail`), camera ~600 kbps. It handles force-stop and lost permission, the browser's own "Stop sharing" bar, and mic/camera denied or missing.
- Components: `Stage` (screen share large, staff cameras inset, paged student gallery), `ControlBar` (mic/camera/screen, raise hand, "Enable audio" when the browser blocks autoplay), `ChatPanel`, `PeoplePanel` (select a person → Allow speaking/camera/screen, Mute, Remove), `HandsPanel`, `HostSettings` (room switches + slow mode), `AttendancePanel` (live, CSV download), `MyTime` (a student's running time in the header).
- New page `/class/[code]/sessions/[sessionId]`: attendance table with search, sort and CSV. The class page lists all sessions. The end-of-class summary shows "Your time in class" for students and "View attendance" for staff.
**Lint fixes:** React's `set-state-in-effect` and `purity` rules flagged three spots (socket state set inside an effect, the subscription effect, a `Date.now()` during render). All were restructured; lint is clean.
**Not yet verified in a real browser with real media:** see Step 31.

### Step 29: Phase 7, hardening
**Problem found while planning for 500 students:** campus networks put hundreds of students behind **one public IP**. The old limits (login 10 / 15 min per IP; API 1,000 / 15 min per IP) would have locked a lecture hall out at 9:00 in production.
**Fix:** signed-in traffic is limited **per account** (2,000 / 15 min). Login/register is limited per **IP + identifier** (10 / 15 min, which stops password guessing on one account) under a loose per-IP ceiling of 3,000 / 15 min.
**Sockets:** per-connection event budget (burst 30, then 10/s). **Bug found by the test:** in Socket.IO an error passed to `next()` from `socket.use` only fires on the *server* socket, so the client's ack hung until timeout. Over-budget events are now answered with `RATE_LIMITED` via their ack and dropped. Socket messages are capped at 64 KB (SDP goes over REST).
**Tests:** `tests/hardening.test.ts` (2): 12 different students log in from one IP while one account is blocked on its 11th guess; 60 rapid events → about 30 refused.

### Step 30: Phase 7, load test (500 students)
**What:** `npm run load-test -w backend -- --students 500` against the running dev API. It inserts accounts directly (one bcrypt hash), joins all students to a class via the real API, connects 500 sockets arriving over 5 s, has 50 students chat, drops and rejoins 50, checks attendance, ends the class, then deletes everything it created. It does **not** touch Cloudflare.
**Result (dev server under ts-node, with MongoDB and all 500 clients on the same laptop):** all 10 checks passed. Join p50 1.4 s, p95 1.9 s, p99 2.2 s, max 2.4 s (target < 5 s). 500 arrivals + 100 churn events reached the host as **8** batched messages. Count fell to 451 while 50 students were away and came back to 501. 50/50 chat messages delivered. All 50 rejoiners kept their time (joinCount 2). 500/500 heard "class ended". 0 attendance records left open.

### Step 31: Phase 8, deploy preparation
**What:** `backend/Dockerfile` (multi-stage, built from the repo root because the workspaces share one lockfile; runs as the `node` user; health check) and `.dockerignore`. `docs/DEPLOY.md`: Atlas, API host (must support WebSockets; run **one** instance), Vercel, every environment variable, smoke-test checklist, Cloudflare billing alert.
**Verified:** `next build` succeeds for all 8 routes. The compiled backend boots with `NODE_ENV=production` and shows rate-limit headers; with the owner's new keys it reported `Cloudflare TURN check: ok` and `sfuConfigured: true`.
**Not verified:** the Docker image build. Docker Desktop was not running, and it was left alone.

### Step 32: Small tests at the owner's request; real-media bug found and fixed
**Date:** 2026-12-04 · **Phase:** 7

**Context:** the owner asked not to use the Cloudflare free tier, then to test with about 5–10 people instead of 500.
- **Load test with 10 students** (no Cloudflare involved): all 10 checks pass, join p50 28 ms. The "batched updates" check was rewritten: N/4 is an unfair bar for tiny classes, so it now expects about one update per second of arrivals plus a few for the drop and the rejoin. The 500-student run still passes under the new rule.
- **Real media, 1 host + 1 student, about 9 minutes in total with a 320×180 / 5 fps synthetic video and a quiet tone** (the browser pane cannot use a real camera or screen picker, so those two APIs were swapped for a canvas and an oscillator in the test tabs only). Estimated Cloudflare usage: a few MB.

**Bug found (the fake Cloudflare could not show it):** pushing a track failed with Cloudflare `410 session_error: "Session appears to be disconnected. Please check if the PeerConnection is connected."` Cloudflare only accepts tracks on a session whose PeerConnection is already connected, and ours was created without an offer.
**Fix:** the browser now opens the session with an initial offer carrying only a data channel (no media), applies Cloudflare's answer and waits for `connected` (15 s timeout with a firewall hint) before any push or pull. Backend: `POST /media/session` requires `{ sessionDescription: offer }` and returns the answer. The fake Cloudflare now enforces the same rule (410 for tracks on a never-connected session), and the media tests send the initial offer.

**Verified for real through Cloudflare after the fix:**
1. Host screen share → the student's browser plays it (320×180, live, labelled "Host Tester · screen").
2. Host microphone → a live, playing audio track in the student's browser (pull + renegotiate both 200).
3. Student is receive-only by default (mic/camera/screen show "off").
4. Student raises hand → it appears in the host's Hands tab → **Allow to speak** → the student's mic button enables → the student unmutes → the host receives their audio.
5. Host **Revoke speaking** → the student's mic is force-stopped (button back to "mic off"), the track disappears for the host, and Cloudflare accepted the forced `tracks/close` (no errors logged).
6. End class → the student's summary shows "Your time in class 7m 04s (79%)". Attendance counted 3 joins each (two page reloads), with time adding up across them.

**Afterwards:** both servers stopped and all test data deleted (0 documents left). Typecheck + lint clean. Media tests 11/11 after the fix; the full suite was 128/128 just before it.
**Still not exercised for real:** cameras, the student gallery, and more than 2 people on media. These follow the same push/pull paths that were verified, but a pilot class should confirm them.

### Step 33: Real department list
**Date:** 2026-12-04 · **Phase:** 1 (config)

**What:** Replaced the 8 placeholder departments with the owner's list. The owner gave short forms; they were expanded as follows (official names to be confirmed):

| Code | Name | Owner wrote |
|---|---|---|
| CSC | Computer Science | computer science |
| SEN | Software Engineering | software |
| CIS | Computer and Information Science | compute and info |
| CEE | Computer and Electronics Engineering | computer and electronics |

**Files:** `backend/src/config/institution.ts`; PRD §1.8 and the data-model example updated.
**How verified:** typecheck clean; `auth.test.ts` 25/25 (tests use `CSC`, which kept its code); the running API serves the new list; the sign-up dropdown shows exactly these four. The one existing dev account already uses a valid code, so no migration was needed.
**Note:** names can be changed at any time; codes are stored on each user, so they should stay fixed once real students sign up.

### Step 34: Pushed to GitHub
**Date:** 2026-12-04

**What:** Initialised git, committed the whole project as `first commit` on `main`, and pushed to https://github.com/folabas/class-connect (the repository was empty beforehand). GitHub's suggested `echo "# class-connect" >> README.md` was skipped because it would have appended a stray heading to the existing README.
**Safety checks before pushing:** `backend/.env` (Cloudflare tokens, JWT secret), `frontend/.env.local`, `node_modules`, `dist` and `.next` are all git-ignored. The staged content was searched for the actual secret values, and none were found. 117 files committed, including `frontend/AGENTS.md` (written automatically by `next dev`; Next.js recommends committing it).

### Step 35: Render deployment config
**Date:** 2026-12-04 · **Phase:** 8

**What:** The owner is deploying the backend to Render. Added `render.yaml` (Blueprint: Node web service, Frankfurt region, Starter plan, one instance, health check `/api/health`, generated `JWT_SECRET`, every other secret prompted via `sync: false`) and `.node-version` (22). `docs/DEPLOY.md` gained a Render section: dashboard settings, environment variables, and six gotchas.
**Verified on a fresh clone of the GitHub repo:** with `NODE_ENV=production` set, Render's build command (`npm ci --include=dev --workspace backend && npm run build --workspace backend`) succeeds. **The same build without `--include=dev` fails with `'tsc' is not recognized`**: with NODE_ENV=production npm skips TypeScript, which is the main trap. The start command (`node backend/dist/server.js`) boots in production mode, reads `PORT` and answers `/api/health`. The Cloudflare keys were left out of that boot so the free tier was not touched. Temp clone and temp database deleted.
**Owner still needs to:** create a MongoDB Atlas cluster and allow Render's IPs (`0.0.0.0/0` on plans without static outbound IPs), set `ALLOWED_ORIGINS`/`FRONTEND_URL` to the frontend's real URL once it is deployed, and choose Starter or above for real classes (the free plan sleeps and drops all sockets).

### Step 36: Production environment values for Render
**Date:** 2026-12-04 · **Phase:** 8

**What:** Created `backend/.env.production` (git-ignored) for pasting into Render: `NODE_ENV=production`, a **new** 64-character JWT secret (different from the local dev one), `ALLOWED_ORIGINS` and `FRONTEND_URL` = `https://class-connect-ruddy.vercel.app`, and the existing Cloudflare keys. `MONGODB_URI` is still a placeholder until the Atlas cluster exists. The local `backend/.env` is unchanged, so development keeps working.
**How verified:** the values pass the app's startup validation (production mode, origin parsed, TURN and SFU detected); the file is git-ignored and nothing env-related is pending in git.
**Next for the owner:** fill in `MONGODB_URI`, paste into Render; set `NEXT_PUBLIC_API_URL` on Vercel to the Render service URL and redeploy the frontend.

### Step 37: Render Docker build fixes
**Date:** 2026-12-04 · **Phase:** 8

**What happened:** the owner created the Render service as a **Docker** service (not the Node runtime from `render.yaml`).
1. First build: `"/backend": not found`, `"/package-lock.json": not found`. Render was building with `backend/` as the build context, but the Dockerfile needs the repo root (shared workspace lockfile).
2. After changing settings: `open Dockerfile: no such file or directory`. The context was now the root, but Render looked for `./Dockerfile` at the root.
**Fix:** moved `backend/Dockerfile` → `Dockerfile` at the repo root, so Render's **default** Docker settings (root directory empty, `./Dockerfile`, context `.`) work with nothing to configure. Updated the comment inside it and `docs/DEPLOY.md`.
**Verified:** Docker Desktop isn't running on this machine, so the image itself was not built. Instead both Dockerfile stages were replayed on a fresh clone: the build stage (`npm ci --workspace backend` + `tsc`) and the runtime stage (clean `npm ci --workspace backend --omit=dev`, then boot `node backend/dist/server.js` in production mode).

**Pushed:** commits `c88e45d`, `5bd0658`, `09a3f04` pushed to GitHub (`main` = `09a3f04`). Only `frontend/.env.example` (blank template) is tracked among env files.

### Step 38: Full screen for shared video
**Date:** 2026-12-04

**What:** Owner asked to be able to watch the screen in full screen. `VideoTile` gained an `allowFullscreen` option: a full-screen button in the top-right corner (always visible on phones, on hover on desktop), plus **double-click** to toggle. **Esc** exits, and the button icon follows full-screen changes made any way. The label stays visible in full screen, and camera tiles switch from crop to fit so nothing is cut off. iPhone Safari can't make a `<div>` full screen, so it falls back to the video element's native full screen. Enabled on the main stage (screen share / host camera), the inset staff cameras and the student camera gallery; not on your own previews.
**Files:** `frontend/src/components/room/MediaElements.tsx`, `frontend/src/components/room/Stage.tsx`.
**How verified:** typecheck + lint clean. In the browser pane, with a host sharing the synthetic test slide, the button appears on the stage, and one click calls `requestFullscreen()` on the stage element from a real user gesture (checked with an instrumented API). The embedded pane holds full-screen requests pending, so actually entering full screen could not be shown there; it needs a normal browser (Chrome/Edge/Firefox/Safari), which grants it on click. A temporary test-only change (button on the presenter's own preview) was removed. A `127.0.0.2` second test address was tried and reverted (the pane blocks it). Test data deleted.

### Step 39: Department-sorted exports, Excel workbook, adaptive screen-share quality
**Date:** 2026-12-04

**1. Exports show full department names, sorted department by department.**
- `departmentName(code)` in `config/institution.ts`. Attendance rows carry both `department` (code) and `departmentName` (full). The API, CSV and Excel all sort by department (full name, A→Z), then student name.
- CSV: `Department` is now the first column with full names; bare codes (CSC, SEN, CIS, CEE) never appear. The join/leave detail CSV is sorted the same way (then by time).
- **New Excel export** `GET /api/sessions/:id/attendance.xlsx` (staff only), made with **ExcelJS** (the owner mentioned openpyxl, which is Python; ExcelJS is the Node equivalent). Sheets: **Summary** (class, times, attended and average % per department), **All students** (one table sorted by department), then **one sheet per department**, each a real Excel table with filter buttons, banded rows and a frozen header. Sheet tab names are capped at 31 characters by Excel, so long names are shortened readably ("Computer & Electronics Eng.", "Computer & Information Science"); the data inside keeps the full names. Strings are written as text, never formulas.
- Frontend: the attendance page shows full department names, sorts by department by default, and has an **Excel by department** button. The live Attendance panel shows the department and an Excel button.
- Dependency: `exceljs@4.4.0` (MIT). `npm audit` flags its nested `uuid@8.3.2` (moderate, GHSA-w5hq-g745-h8pq: v3/v5/v6 with a caller-supplied buffer). ExcelJS only calls `uuid.v4`, so the issue does not apply here. A forced `uuid@11` override needs a clean reinstall to take effect and was reverted. **Accepted for now.**

**2. Adaptive screen-share quality** (owner's tiers): poor **600 kbps** ceiling (congestion control may go down to ~500), normal **800 kbps**, good **1.5 Mbps**.
- `frontend/src/lib/screenQuality.ts` (pure functions): `classifyNetwork` (poor if upload estimate < 1 Mbps, loss > 5% or RTT > 400 ms; good if ≥ 2 Mbps, loss < 2% and RTT < 250 ms; else normal), `TierTracker` (drop after 2 readings in a row, rise after 3, so quality doesn't flap), `sampleFromStats` (reads the selected ICE candidate pair's `availableOutgoingBitrate`/RTT and Cloudflare's `remote-inbound-rtp` loss for the screen track only), and `initialTier` (browser network hint).
- `useClassMedia` checks every 5 s while sharing and applies the cap with `RTCRtpSender.setParameters`. The presenter's stage label shows it, e.g. "You are sharing · Good connection · 1.5 Mbps".
- **Scope:** this adapts to the **presenter's** upload. Per-viewer adaptation (a student on a weak link getting a lighter stream than one on a strong link) would need simulcast through Cloudflare. Not built yet.

**Tests:** new `tests/exports.test.ts` (6): department order, no bare codes, detail CSV order, API names, workbook sheets, tables and rows, staff-only, formula text. Updated `attendance.test.ts` for the new CSV column order. Screen-quality rules checked with a one-off script (caps, classification, smoothing, stats parsing); the frontend has no test runner. **Browser:** attendance page with 6 students from all 4 departments showed full names sorted department by department; the real `.xlsx` and `.csv` downloaded from the running server matched. Adaptive quality was not exercised over a real network (it needs live media and changing network conditions). Test data deleted.

### Step 40: Four more departments
**Date:** 2026-12-04

**What:** Added Cybersecurity (CYB), Computer Science and Economics (CSE), Information Technology (IFT) and Information Systems (IFS) to `config/institution.ts`; 8 departments in total. PRD and data-model doc updated.
**How verified:** typecheck clean; codes unique; the running API serves all 8 (so the sign-up dropdown shows them); the new names fit Excel's 31-character sheet-tab limit without shortening.

### Step 41: Pulled the "Ui Overhaul", built, fixed, tested
**Date:** 2026-12-08

**Pulled:** commit `a99f9d5` "Ui Overhaul" by GitHub user mojojompe (fast-forward; no local work pending): rebrand to **KLASS** (logos, icon), new landing page, auth, classes, class, account and room UIs (floating control button, drawers), a separate **Host controls** page (`/class/[code]/room/[sessionId]/host`), a preferences module, two new icon packages (`@hugeicons/react`, `@hugeicons/core-free-icons`), and two backend endpoints: **edit profile** `PATCH /api/auth/me` (name, department) and **change password** `POST /api/auth/password` (requires the current password).

**Builds:** `npm install` OK. Backend `tsc` build, frontend typecheck, lint and `next build` (all routes including `/host`) all passed with no errors. Earlier features survived the overhaul: full screen, adaptive screen-quality badge, Excel/CSV downloads, full department names.

**Fixed:**
1. **Host controls left the live room.** The Host Controls button was a same-tab link: clicking it unmounted the room, which stopped the host's mic and screen share and added an attendance leave/rejoin. It now opens in a **new tab** (`target="_blank"`, labelled "opens in a new tab"). The server counts two tabs as one participant, so presence and attendance are unaffected (verified: Participants 1, one attendance record, room tab still connected).
2. **Change password had no attempt limit**, so a stolen sign-in could be used to guess the current password. Added `passwordChangeLimiter` (5 attempts / 15 min **per account**, not per IP, because of campus NAT). Edit profile now has the standard per-account write limit.
3. **No tests for the new endpoints.** Added `tests/profile.test.ts` (8): profile update works and can't touch matric/email; bad department/name rejected; sign-in required; password change works (new password works, old stops, stored hashed); wrong current and short new password rejected; per-account limit with another account on the same network unaffected.

**Checked in the browser** (test account on `127.0.0.1`, no Cloudflare media): landing, sign-in, classes, room, host controls (in a second tab) and account pages load with **no console errors**. Matric-number login still works, although the sign-in field is now `type="email"` with an email placeholder (UX note for the designer).
**Notes for the owner:** the home page no longer has the System status card; use `/api/health` to check the backend. Changing a password does not sign out other devices (sign-in tokens are stateless and last 7 days).

### Step 42: Host controls as an in-room panel (no new tab)
**Date:** 2026-12-08

**What:** The owner didn't want Host Controls to open a new tab. It is now a **panel inside the room** (`components/room/HostControlsSheet.tsx`) that slides in from the right, with tabs for **Permissions**, **Hands**, **People** and **Attendance**, plus Lock and End class in its header. Opening it doesn't navigate, so the host's mic, screen share and attendance keep running. It reuses the room's own connection (no second socket). It sits under the floating control button, which stays usable (mic, camera, share), and has bottom padding so content isn't hidden. Esc or ✕ closes it, and the Host Controls button toggles it (shown as pressed while open). The People/Chat drawers and the host panel close each other so they never overlap. `ControlBar` no longer supports links: the `href`/`newTab` props and the now-unused `code`/`sessionId` props were removed.
**Note:** the separate `/class/[code]/room/[sessionId]/host` page still exists and works if visited directly, but nothing links to it any more.
**How verified:** typecheck + lint clean; production build OK. In the browser as a test host: clicking Host Controls kept the same URL and tab; the panel showed all four tabs; turning on "Students can unmute" reached the server (`studentAudio: true`); the Attendance tab showed live data; Esc closed it; the control button stayed visible throughout. The only console errors were two expected 401s from a stale saved sign-in before login. Test data deleted.

### Step 43: Make co-host from inside the room; toolbar no longer covers panels
**Date:** 2026-12-08

**What:**
1. **Make co-host / Remove co-host in the room.** The host can now select someone in the room's People list (the People drawer, or Host Controls → People) and toggle co-host, without going to the class page. Host only: the button is hidden for co-hosts and the server enforces it anyway. It uses the existing `PUT/DELETE /api/classes/:id/cohosts/:userId`; the server already broadcasts the role change live (`participants:delta` updated + `class:role` to the person, who gets the staff room and host tools without reconnecting).
2. **Overlap fix.** The expanded floating toolbar covered the bottom of the People/Chat drawers, hiding a selected person's buttons (Mute, Remove, co-host). Opening Chat, People or Host Controls now collapses the toolbar.
**Files:** `frontend/src/components/room/PeoplePanel.tsx` (`onSetCohost`), `HostControlsSheet.tsx` (pass-through), `ControlBar.tsx` (collapse on open), `app/class/[code]/room/[sessionId]/page.tsx` (`setCohost`).
**How verified:** typecheck + lint clean, production build OK. In the browser, a test host in a live room with a test student connected from a script: expand → People (the toolbar collapsed by itself) → select student → **Make co-host** → badge changed to Co-host and the button became Remove co-host; the student's connection received `class:role → cohost` live; **Remove co-host** reverted it. The only console errors were the known pre-login 401s from a stale saved sign-in. Test data deleted.

### Step 44: Weekly cost estimate for 300-student classes
**Date:** 2026-12-08

**What:** The owner asked for the weekly cost at 300 students per class, 2-hour classes, 5 or 3 classes a week. Added `docs/07-COST-AND-SCALING.md` §7.6 with the method, the pricing used (Cloudflare checked on its own docs: $0.05/GB egress, 1,000 GB/month free shared by SFU and TURN, TURN free with the SFU), per-scenario bandwidth, fixed hosting and totals. Typical (normal-quality screen share + audio, Render Standard, Atlas M0, Vercel Pro): **≈ $55.55/week for 5 classes, ≈ $32.87/week for 3 classes**. Biggest risk flagged: student cameras (up to ≈ $48.60 per class-hour).
**Caveat:** bitrates are the app's caps (upper bounds); Render, Atlas and Vercel prices come from secondary sources and should be re-checked.
