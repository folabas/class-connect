# 9. Architecture Decision Records

Format: context → decision → alternatives → consequences. New decisions are appended; superseded ones are marked, not deleted.

---

## ADR-001: Use an SFU (Cloudflare Realtime SFU) instead of a peer-to-peer mesh
**Date:** 2026-12-04 · **Status:** Accepted

**Context.** ConnectUS uses a WebRTC mesh: every browser connects to every other, capped at 10. A class needs 500+ people. Even if students never turn on video, the host's audio and screen must reach every student. In a mesh that is N−1 uploads from the host's laptop, which is impossible at 500.

**Decision.** Route all media through **Cloudflare Realtime SFU**. The host uploads once; Cloudflare forwards to each viewer.

**Alternatives.**
- *LiveKit (cloud or self-hosted)*: has rooms, permissions, recording and webhooks built in, so it is less custom code. But it is another vendor and another bill; self-hosting means running media servers.
- *mediasoup (self-hosted)*: maximum control, but we would run and scale media servers ourselves.
- *Mesh*: rejected; cannot scale.

**Consequences.** Same Cloudflare account and free allowance as the TURN server already in use. Cloudflare provides only sessions and tracks, so **we build room, permission and track-registry logic ourselves**. No built-in recording: if recording becomes a must-have, revisit LiveKit.

---

## ADR-002: Proxy all SFU calls through our backend
**Date:** 2026-12-04 · **Status:** Accepted

**Context.** The host must control who may publish audio/video/screen. UI-only restrictions can be bypassed.

**Decision.** The Cloudflare SFU app token stays server-side. Browsers publish and subscribe only via our `/media/*` endpoints, which run the permission check first. Revocation closes tracks at the SFU.

**Consequences.** Real enforcement. Our backend is on the signalling path for every join (≈ 2–3 API calls per participant). Media itself never touches our servers.

---

## ADR-003: Students receive-only by default; host controls video/audio/screen
**Date:** 2026-12-04 · **Status:** Accepted

**Context.** Students will mostly not turn on video. The host should decide whether students may turn on video for everyone.

**Decision.** Room-wide switches (`studentVideo`, `studentAudio`, `studentScreen`) default **off**, plus per-student overrides (e.g. allow one student to speak).

**Consequences.** Bandwidth is dominated by host audio + screen (~135–225 GB per 500-student hour), which keeps cost inside or near the free tier for typical use.

---

## ADR-004: Attendance as presence segments with server-side heartbeats
**Date:** 2026-12-04 · **Status:** Accepted

**Context.** Time-in-class must accumulate across leave/rejoin, survive dropped connections fairly, and not double-count multiple tabs.

**Decision.** Store segments (open on first connection, close on last disconnect / heartbeat timeout / session end) and a running per-student total. Server clock only. A timed-out segment closes at the last heartbeat.

**Consequences.** Accurate to about ±1 minute; full audit trail for disputes; requires a background sweeper and boot-time recovery.

---

## ADR-005: Keep the ConnectUS stack (MERN + Socket.IO), npm, new repository
**Date:** 2026-12-04 · **Status:** Accepted (repo location to confirm)

**Context.** The ConnectUS stack already works: Next.js, Express 5, MongoDB, Socket.IO, JWT, Cloudflare TURN integration with tests.

**Decision.** Same stack in a **new project** (ClassConnect), copying proven modules rather than turning the watch-party app into a classroom. npm (not pnpm).

**Consequences.** Faster start and familiar code. The two codebases diverge; fixes to shared modules must be ported manually.

---

## ADR-006: Single account type, no admin, hardcoded institution config
**Date:** 2026-12-04 · **Status:** Accepted

**Context.** The owner answered the PRD open questions: any user can create classes, there is no admin, departments are hardcoded, matric numbers follow `LCU/UG/23/25792`.

**Decision.** One sign-up path for everyone (name, department, matric number, email, password). Host/co-host/student are per-class roles on `ClassMember`. Departments and the matric pattern live in `config/institution.ts`, served to the frontend via `GET /api/institution`.

**Consequences.** No admin UI to build. Changing departments or the matric rule needs a code change and redeploy. Since anyone can host, abuse controls (rate limiting class creation) matter more.

---

## ADR-007: Lobby time counts; % measured against taught time
**Date:** 2026-12-04 · **Status:** Accepted

**Context.** The owner wants time waiting before the host starts to count.

**Decision.** Opening the lobby creates a `waiting` session; segments open on join. The total includes lobby time. The percentage uses host start → end as the denominator, capped at 100%, with lobby minutes shown separately. Waiting sessions with no host start are cancelled after 3 hours.

**Consequences.** Students who arrive early are credited. One very early arrival does not distort everyone else's %. Needs the extra `waiting`/`cancelled` session states.
