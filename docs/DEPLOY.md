# Deploying ClassConnect

Three pieces: **MongoDB** (Atlas), the **API** (Node, long-lived WebSockets), the **web app** (Next.js). Media goes browser ↔ Cloudflare directly and never through your servers.

## 1. MongoDB Atlas
1. Create a cluster (M10 or larger for real classes; the free M0 is fine for a pilot of a few dozen people).
2. Create a database user and allow your API host's outbound IPs under Network Access.
3. Copy the connection string as `MONGODB_URI`, e.g. `mongodb+srv://user:pass@cluster.mongodb.net/classconnect`.

## 2. API (backend)
Any host that supports **WebSockets and long-running processes**: Render, Railway, Fly.io, a VPS. Serverless functions (Vercel functions, Lambda) will **not** work, because sockets must stay open for the whole class.

**With Docker** (build from the repository root):
```powershell
docker build -f backend/Dockerfile -t classconnect-api .
docker run -p 5000:5000 --env-file backend/.env classconnect-api
```
**Without Docker:** `npm ci --workspace backend`, `npm run build --workspace backend`, `node backend/dist/server.js`.

**Environment variables** (full list with comments in `backend/env.example`):

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` (turns rate limiting on) |
| `PORT` | whatever the host provides |
| `MONGODB_URI` | from Atlas |
| `JWT_SECRET` | a new 48-byte random string, **not** the dev one |
| `ALLOWED_ORIGINS` | your web app's URL, e.g. `https://classconnect.example.edu` |
| `FRONTEND_URL` | same as above |
| `CLOUDFLARE_TURN_KEY_ID` / `CLOUDFLARE_TURN_API_TOKEN` | from Cloudflare → Realtime → TURN |
| `CLOUDFLARE_SFU_APP_ID` / `CLOUDFLARE_SFU_APP_TOKEN` | from Cloudflare → Realtime → SFU |

**Health check:** `GET /api/health`. It also reports whether Cloudflare TURN is actually accepted (`cloudflareTurn: "ok"`) and whether the SFU is configured.

**Run ONE instance.** Presence, raised hands and the media registry are in memory (docs/07 section 7.4). Running two instances would split a class in half. Scaling out later needs the Socket.IO Redis adapter, sticky sessions, and that state moved into Redis.

**Proxy:** the app trusts one proxy hop (`trust proxy = 1`) so rate limits see real client IPs. Make sure your host's load balancer forwards WebSocket upgrades.

## 3. Web app (frontend)
Vercel (or any Next.js host). Set **one** variable at build time:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | the API's public URL, e.g. `https://api.classconnect.example.edu` |

Build: `npm run build --workspace frontend` (verified to build cleanly).

## 4. Smoke test after deploying
1. `GET https://<api>/api/health` → `cloudflareTurn: "ok"`, `sfuConfigured: true`.
2. Sign up two accounts (two browsers), create a class, join by link.
3. Host starts the class; the student's lobby turns Live.
4. Host shares their screen and unmutes; the student sees and hears it.
5. Student raises hand → host clicks **Allow to speak** → student unmutes → host clicks **Revoke** → student's mic stops.
6. Chat both ways; host deletes a message.
7. Host ends the class → both see the summary → host downloads the attendance CSV.

## 5. Cost guard
Cloudflare Realtime: 1,000 GB/month free (TURN + SFU combined), then about $0.05/GB. One 500-student hour with screen share is roughly 135–225 GB (docs/07). Set a **billing alert** in the Cloudflare dashboard before the first real class.
