# 8. Build Plan

Each phase ends with something that **runs and is tested**. Every step inside a phase gets an entry in [BUILD-LOG.md](BUILD-LOG.md).

## Phase 0: Project setup
- Create repo: `frontend/` (Next.js) and `backend/` (Express), npm workspaces.
- Copy from ConnectUS: `config/env.ts`, `config/database.ts`, auth middleware, JWT utils, rate limiter, `services/cloudflareTurn.ts`, `controllers/webrtcController.ts`, Socket.IO auth middleware, vitest setup, shadcn UI components.
- `.env.example` for both apps; reuse the existing Cloudflare TURN key; create a **Cloudflare Realtime SFU app** (app ID + token).
- **Done when:** both apps boot, `GET /api/health` and `GET /api/webrtc/ice` respond, tests run green.

## Phase 1: Accounts
- User model with `fullName`, `department`, `matricNumber` (required, unique, normalised). No account type.
- `config/institution.ts`: hardcoded department list (placeholders) + matric pattern; `GET /api/institution`.
- Register / login (email or matric) / me. Sign-up form with department dropdown and matric hint `LCU/UG/23/25792`.
- **Done when:** `lcu/ug/23/25792` is accepted and stored as `LCU/UG/23/25792`; malformed matric → `INVALID_MATRIC`; duplicate → `MATRIC_TAKEN`; unknown department → `INVALID_DEPARTMENT`; login by matric works; tests cover all of these.

## Phase 2: Classes & sessions (no media yet)
- Class, ClassMember, ClassSession models; join codes; co-hosts.
- Lobby (`waiting` session) → host start (`live`) → end; lock; one-open-session rule; cancel waiting sessions after timeout.
- Socket.IO: `session:join/leave`, `session:state`, batched participant updates, participant count.
- Class list, create-class page, lobby, empty live room with participant list (virtualised).
- **Done when:** 2 browsers can see each other join/leave a live session; end session kicks everyone to a summary screen.

## Phase 3: Media via Cloudflare SFU
- Media service: create session, push, pull, renegotiate, close (backend proxy).
- `useClassMedia` hook: single RTCPeerConnection; host publishes mic + screen share; students pull.
- Confirm Cloudflare API details; log them.
- **Done when:** host's audio and screen are seen/heard by several browsers on different networks (incl. one forced through TURN).

## Phase 4: Permissions & host controls
- Room-wide switches, per-student grants, `canPublish` resolver (unit-tested).
- Push gate (403), revocation (Cloudflare close tracks + `media:force-stop`).
- Mute, remove (+ block rejoin), raise hand queue, allow-to-speak flow.
- Student video gallery: paged, subscribe-visible-only.
- **Done when:** a student cannot publish when disallowed **even by calling the API directly**; revoking stops their audio for everyone within ~1 s.

## Phase 5: Chat
- `chat:send` with rate limit, slow mode, chat-off switch, message persistence, paged history, host delete.
- Virtualised chat UI.
- **Done when:** 500 simulated clients chatting do not degrade the room; history loads on rejoin.

## Phase 6: Attendance
- AttendanceSegment / AttendanceRecord, join/leave hooks, heartbeats, sweeper, session-end closing, boot recovery.
- Live attendance panel for host; CSV export (summary + segment detail); student "my attendance" view.
- **Done when:** all tests in [Attendance §5.7](05-ATTENDANCE.md#57-tests-that-must-exist) pass.

## Phase 7: Load test & hardening
- 500-socket load script; ≥ 50 headless WebRTC subscribers.
- Reconnect handling (network change, laptop sleep), error states (SFU unavailable, TURN failed).
- Security pass: rate limits, zod on every input, role checks on every event, secrets audit.
- **Done when:** load-test results recorded in build log and meet [PRD §1.4](01-PRD.md#14-non-functional-requirements).

## Phase 8: Deploy
- Backend host with WebSockets, MongoDB Atlas, frontend on Vercel, production env vars, CORS origins.
- Pilot class with real students; collect feedback.

## Later (post-v1)
Recording, polls/quizzes, breakout rooms, whiteboard, LMS export, multi-instance backend with Redis.

## Phase 9 (later): Class summary text

**Goal:** after a session ends, the host and students get a written summary of the whole class: main topics, key points, definitions, any assignments or deadlines mentioned, and questions asked.

**How it would work:**

```mermaid
flowchart LR
    A[Host audio track<br/>on Cloudflare SFU] --> B[Server-side audio capture]
    B --> C[Speech-to-text<br/>timestamped transcript]
    D[Chat log<br/>already stored] --> E
    C --> E[LLM summarisation]
    E --> F[(ClassSummary<br/>saved per session)]
    F --> G[Summary page + download]
```

1. **Capture audio.** A server-side participant subscribes to the host's (and co-hosts') audio track on the SFU and streams it out. Students' audio is only included when they were given permission to speak. This needs the same capture plumbing as recording, so it is best built **together with or after recording**.
2. **Transcribe.** Speech-to-text, either live in chunks during the class or in one batch after it ends. The result is a timestamped transcript.
3. **Summarise.** Send the transcript plus the chat log to an LLM with a fixed prompt and output structure (overview, topics with timestamps, key points, action items/deadlines, questions raised). Long classes are summarised in chunks, then combined.
4. **Store and show.** A `ClassSummary` document per session (summary, transcript reference, model used, generated at). A summary page in the session history, with copy and download. The host can edit before sharing with students.

**Decisions to make at that phase:**
- Speech-to-text and LLM provider (and cost per class-hour).
- Live transcription (captions during class as a bonus) or after-class batch (simpler, cheaper).
- Who sees the summary: host only, or host-approved for students.
- Consent and notice: a visible "this class is being transcribed" banner; host can switch it off per session.
- How long transcripts are retained.

**Done when:** ending a 1-hour test class produces a structured summary within a few minutes that the host can edit and publish to students.
