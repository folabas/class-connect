# ClassConnect (working name)

An online classroom for large university lectures: one host (lecturer) and co-hosts teaching **500+ students in a single room**, with audio, screen sharing, optional video, chat, and **automatic attendance that keeps counting time across leave/rejoin**.

> **Status:** Phases 0–7 built and tested; Phase 8 (deploy) prepared, see [docs/DEPLOY.md](docs/DEPLOY.md). Phase 9 (class summaries) is for later.
> **Rule for this project:** every build step is recorded in [docs/BUILD-LOG.md](docs/BUILD-LOG.md) as it happens, covering what changed, why, which files, and how it was verified.

## Documentation map

| # | Document | What it answers |
|---|---|---|
| 1 | [Product requirements](docs/01-PRD.md) | What we are building and for whom; what is in and out of v1 |
| 2 | [Architecture](docs/02-ARCHITECTURE.md) | Stack, components, how media/chat/signalling flow |
| 3 | [Data model](docs/03-DATA-MODEL.md) | MongoDB collections, fields, indexes |
| 4 | [Roles & permissions](docs/04-PERMISSIONS.md) | Host/co-host/student powers and how they are enforced |
| 5 | [Attendance](docs/05-ATTENDANCE.md) | How cumulative time-in-class is measured |
| 6 | [API & realtime events](docs/06-API-AND-EVENTS.md) | REST endpoints and Socket.IO events |
| 7 | [Cost & scaling](docs/07-COST-AND-SCALING.md) | Bandwidth maths, Cloudflare cost, scaling limits |
| 8 | [Build plan](docs/08-BUILD-PLAN.md) | Phases, order of work, done-criteria per phase |
| 9 | [Decisions](docs/09-DECISIONS.md) | Architecture decision records (why X over Y) |
| — | [Deploy guide](docs/DEPLOY.md) | Hosting, environment variables, smoke test, cost guard |
| — | [Build log](docs/BUILD-LOG.md) | Running, step-by-step record of the build |

## Stack at a glance

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, shadcn/Radix UI, `socket.io-client`
- **Backend:** Node.js, Express 5, TypeScript, Socket.IO 4, Mongoose 9 (MongoDB), JWT auth, zod validation
- **Media:** WebRTC through **Cloudflare Realtime SFU** (selective forwarding unit), with **Cloudflare Realtime TURN** for restrictive networks
- **Package manager:** npm (npm workspaces if a monorepo is used; not pnpm)

## Running locally

Requirements: Node 22+, MongoDB on `127.0.0.1:27017`.

```powershell
npm install
copy backend\env.example backend\.env      # then fill in JWT_SECRET and Cloudflare keys
copy frontend\.env.example frontend\.env.local
npm run dev:backend                        # API on http://localhost:5000
npm run dev:frontend                       # web on http://localhost:3000
npm test                                   # backend tests (uses classconnect_test DB; never calls Cloudflare)
npm run load-test -w backend -- --students 10   # needs the API running; realtime + attendance only
```

The home page shows live system status: API, Cloudflare TURN (working / key rejected / unreachable) and Cloudflare SFU.

## Origin

The foundations (auth, Socket.IO setup, Cloudflare TURN credential service, Express/Mongo scaffolding, test setup) are carried over from the existing **ConnectUS** project at `Documents/ConnectUS`. ConnectUS is a watch-party app with a peer-to-peer mesh capped at 10 people. ClassConnect replaces the mesh with an SFU so a room can hold 500+. See [Decisions → ADR-001](docs/09-DECISIONS.md).
