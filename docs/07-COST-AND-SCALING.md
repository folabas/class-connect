# 7. Cost & Scaling

## 7.1 Cloudflare Realtime pricing (as understood at planning time)

- **1,000 GB / month free**, shared between SFU and TURN
- **$0.05 / GB** egress beyond that
- Billed on data Cloudflare **sends out** to participants

> Re-check current pricing on Cloudflare's site before launch and record it in the build log.

## 7.2 Bandwidth per class-hour (500 students)

Formula: `GB/hour ≈ bitrate_Mbps × viewers × 3600 / 8 / 1000`

| Scenario | Per viewer | 500 viewers × 1 h | Free tier covers |
|---|---|---|---|
| Host audio only | ~0.04 Mbps | **≈ 9 GB** | ~110 class-hours/month |
| Audio + screen share | ~0.6–1 Mbps | **≈ 135–225 GB** | ~4–7 class-hours/month |
| Audio + screen + host camera | ~1.5–2.5 Mbps | ≈ 340–560 GB | ~2–3 class-hours/month |
| Students allowed video (25 visible tiles, low layer ~0.15 Mbps each) | +~3.75 Mbps for viewers who open the gallery | can dominate | use sparingly |

Beyond the free tier, audio + screen share costs roughly **$7–11 per extra 500-student class-hour**.

## 7.3 Levers to keep cost down

1. **Students receive-only by default.** This is already the plan.
2. **Screen share at low fps** (5–15) with `contentHint = "detail"`. Slides barely change between frames.
3. **Host camera off by default**, or a small low-resolution layer.
4. **Simulcast + viewer-side quality choice**: thumbnail-size layer unless the viewer expands.
5. **Subscribe only to what is visible.** Never pull 500 student video tracks.
6. **Audio-only mode** toggle for students on mobile data.

## 7.4 Backend scaling

| Concern | One instance (v1) | When to change |
|---|---|---|
| Socket.IO connections | 500–1,000 per room is comfortable on one Node process | Multiple concurrent large classes, or > ~5k total sockets |
| Broadcast storms | Batch join/leave broadcasts to ≤ 1/s; send counts rather than full lists | Always |
| Chat | Rate limit per user (e.g. 1 msg / 2 s, burst 3), 500 chars | Always |
| Media proxy calls | Each join = ~2–3 Cloudflare API calls; 500 joins at 9:00 ≈ 1,500 calls in a minute | Add jittered client retry; watch Cloudflare rate limits |
| Multiple instances | n/a | Add `@socket.io/redis-adapter`, sticky sessions at the load balancer, move live media state to Redis |
| MongoDB | Atlas shared tier is fine for dev; M10+ for production class loads | Write volume rises with heartbeats. Heartbeats update one field and are cheap. |

## 7.5 Load testing (must happen before first real class)

- Simulate **500 Socket.IO clients** joining within 60 s, heartbeating and chatting (script in `backend/scripts/`).
- Simulate **≥ 50 real WebRTC subscribers** (headless Chrome) pulling host audio + screen, and extrapolate SFU behaviour.
- Verify attendance totals for simulated clients that drop and rejoin.
- Record results (CPU, memory, p95 join time, errors) in the build log.
