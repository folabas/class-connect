# 2. Architecture

## 2.1 Overview

```mermaid
flowchart LR
    subgraph Browser["Browser (Next.js app)"]
        UI[Class UI]
        PC[RTCPeerConnection]
        SIO[socket.io-client]
    end

    subgraph Backend["Backend (Express + Socket.IO)"]
        REST[REST API]
        RT[Realtime gateway<br/>Socket.IO]
        PERM[Permission service]
        MEDIA[Media service<br/>Cloudflare SFU proxy]
        ATT[Attendance service]
        TURNSVC[TURN credential service]
    end

    DB[(MongoDB)]
    SFU[[Cloudflare Realtime SFU]]
    TURN[[Cloudflare Realtime TURN]]

    UI --> REST
    SIO <--> RT
    REST --> PERM
    RT --> PERM
    REST --> MEDIA
    MEDIA -- "App token (server-side only)" --> SFU
    PC <-- "WebRTC media (audio, screen, video)" --> SFU
    PC -. "relay when needed" .-> TURN
    REST --> TURNSVC
    TURNSVC -- "Key token (server-side only)" --> TURN
    RT --> ATT
    ATT --> DB
    REST --> DB
    RT --> DB
```

There are three separate channels:

| Channel | Carries | Technology |
|---|---|---|
| **Media** | Audio, screen share, camera | WebRTC → Cloudflare Realtime SFU (TURN when the network requires it) |
| **Control / realtime** | Joins, leaves, permissions, mute/remove, raise hand, chat, heartbeats | Socket.IO on our backend |
| **Data** | Accounts, classes, sessions, attendance, chat history | REST (Express) + MongoDB |

## 2.2 Why an SFU (and not the ConnectUS mesh)

ConnectUS connects every browser to every other browser (**mesh**). With N people, each person uploads N−1 copies of their stream. That works up to about 6–10 people.

In a 500-person class, even with all student cameras off, the host's **audio and screen share** must reach 499 people. In a mesh the host would upload 499 copies, which is impossible.

With an **SFU**, the host uploads **once** to Cloudflare, and Cloudflare forwards that stream to each viewer:

```mermaid
flowchart LR
    H[Host] -- "1 upload" --> SFU[[Cloudflare SFU]]
    SFU --> S1[Student 1]
    SFU --> S2[Student 2]
    SFU --> S3[...]
    SFU --> S500[Student 500]
```

See [ADR-001](09-DECISIONS.md) for the decision and alternatives (LiveKit, mediasoup).

## 2.3 How Cloudflare Realtime SFU is used

Cloudflare's SFU has no concept of "rooms" or "users". It only knows **sessions** (one per peer connection) and **tracks** (named media streams inside a session). Our backend provides the room logic on top.

- Every participant opens **one RTCPeerConnection** to Cloudflare = one Cloudflare **session**.
- **Publishing** (push): the browser creates an SDP offer for its local track(s) and sends it to **our backend**. The backend checks permissions and, if allowed, forwards it to Cloudflare's "add tracks" API. It returns Cloudflare's answer to the browser.
- **Subscribing** (pull): the browser asks our backend for the room's current published tracks. The backend asks Cloudflare to add those remote tracks to the viewer's session, and returns the SDP for the browser to answer.
- **Revoking:** when the host revokes a permission, the backend calls Cloudflare's **close tracks** API on the student's session, so the media stops at the SFU even if the student's browser misbehaves.
- The **Cloudflare app token never reaches the browser.** This is what makes server-side permission enforcement possible: a browser cannot publish without going through our backend.

```mermaid
sequenceDiagram
    participant B as Student browser
    participant API as Our backend
    participant CF as Cloudflare SFU

    B->>API: POST /media/session
    API->>CF: create session
    CF-->>API: sessionId
    API-->>B: sessionId + ICE servers (TURN)

    Note over B,CF: Subscribe to host audio + screen
    B->>API: POST /media/pull
    API->>CF: add remote tracks (host's sessionId + trackNames)
    CF-->>API: SDP offer
    API-->>B: SDP offer
    B->>API: PUT /media/renegotiate (SDP answer)
    API->>CF: renegotiate
    Note over B,CF: Media flows directly between browser and Cloudflare

    Note over B,CF: Student tries to unmute
    B->>API: POST /media/push (audio offer)
    API->>API: permission check
    alt allowed
        API->>CF: add local track
        CF-->>API: SDP answer
        API-->>B: SDP answer
    else not allowed
        API-->>B: 403 MEDIA_NOT_PERMITTED
    end
```

> Exact Cloudflare endpoint names, payloads and flags (e.g. for closing tracks without renegotiation) are confirmed against Cloudflare's docs during Phase 3 and recorded in the build log.

## 2.4 Media profile

| Who | Publishes | Default |
|---|---|---|
| Host / co-host | Mic (Opus), screen share, camera (optional) | Mic + screen on demand |
| Student | Nothing | Receive-only |
| Student, when permitted | Mic, camera, screen | Only what the host allowed |

Settings to keep bandwidth low (see [Cost & scaling](07-COST-AND-SCALING.md)):

- Screen share: `contentHint = "detail"`, 5–15 fps, ~0.5–1 Mbps cap.
- Host camera: simulcast (low/high layers) so viewers on weak networks receive the low layer.
- When student video is allowed: show **at most ~25 tiles per page** and only **subscribe to visible tiles**.
- Audio: Opus, mono, ~32–48 kbps; active-speaker detection drives the UI highlight.

## 2.5 Backend modules

| Module | Responsibility | Reused from ConnectUS? |
|---|---|---|
| `config/env` | zod-validated environment | Yes, extended |
| `auth` | Sign-up (name, department, matric), login, JWT | Yes, extended |
| `turn` | Mint/cache Cloudflare TURN ICE servers | Yes, `services/cloudflareTurn.ts` as is |
| `classes` | Create/list classes, join codes, co-hosts | New (pattern from `roomController`) |
| `sessions` | Start/end live sessions, lock room | New |
| `media` | Proxy to Cloudflare SFU: sessions, push, pull, close | New |
| `permissions` | Room-wide switches + per-user grants; the single "may X do Y" check | New |
| `realtime` | Socket.IO: auth middleware, room join/leave, control events, chat, heartbeats | Yes, auth middleware + structure from `sockets/index.ts` |
| `chat` | Persist messages, rate limit, moderation | Partly (`models/Message.ts`) |
| `attendance` | Presence segments, totals, sweeper, CSV export | New |

## 2.6 Frontend structure (planned)

```
src/app/
  auth/                 sign-up (name, department, matric) + login
  (app)/classes/        my classes, create class
  class/[code]/         lobby → live room
src/components/class/
  Stage.tsx             host screen share / camera (main view)
  ParticipantList.tsx   virtualised list for 500+ names
  HostControls.tsx      room-wide switches, lock, end
  ParticipantMenu.tsx   mute / remove / grant per user
  RaisedHands.tsx
  Chat.tsx              virtualised message list
  AttendancePanel.tsx   live totals + CSV export
src/hooks/
  useClassMedia.ts      one RTCPeerConnection to Cloudflare, push/pull
  useClassSocket.ts     control events, heartbeats
```

Long lists (participants, chat) **must be virtualised**. Rendering 500 DOM rows on every presence change will freeze low-end phones.

## 2.7 Deployment (planned)

| Piece | Where |
|---|---|
| Frontend | Vercel (or any Node host) |
| Backend | Single Node instance at first (Render/Railway/Fly/VPS). Must support WebSockets and long-lived connections. |
| MongoDB | MongoDB Atlas |
| Media | Cloudflare Realtime (SFU + TURN), same Cloudflare account ConnectUS already uses |

Scaling beyond one backend instance needs the Socket.IO **Redis adapter** and sticky sessions; see [Cost & scaling](07-COST-AND-SCALING.md).
