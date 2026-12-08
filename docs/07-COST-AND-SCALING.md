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

## 7.6 Weekly cost: 300 students, 2-hour classes (calculated 2026-12-08)

**Pricing used** (checked 2026-12-08): Cloudflare Realtime **$0.05/GB** for traffic sent to viewers, **first 1,000 GB/month free**, shared by SFU and TURN; TURN is free when used with the SFU; publishing into Cloudflare is free. Render Starter about $7/mo, Standard about $25/mo. MongoDB Atlas M0 free, M10 about $57/mo; Vercel Hobby free (non-commercial use only), Pro about $20/mo. *Re-check the Render, Atlas and Vercel prices before budgeting.*

**Method:** each viewer receives the presenter's stream, so data = stream bitrate × 300 viewers × hours. The free 1,000 GB/month is spread evenly at about **231 GB/week**. Bitrates are the app's real caps: adaptive screen share 600 / 800 / 1,500 kbps, audio about 40 kbps, host camera 600 kbps. These are ceilings: static slides usually use less, so real bills are likely lower.

### Bandwidth (Cloudflare)

| What is shared | GB per class-hour | 5 classes/wk (10 h): GB / **cost** | 3 classes/wk (6 h): GB / **cost** |
|---|---|---|---|
| Audio only | 5.4 | 54 GB / **$0** | 32 GB / **$0** |
| Screen share, poor connection (600 kbps) + audio | 86.4 | 864 GB / **$31.66** | 518 GB / **$14.38** |
| **Screen share, normal (800 kbps) + audio (typical)** | **113.4** | **1,134 GB / $45.16** | **680 GB / $22.48** |
| Screen share, good (1.5 Mbps) + audio | 207.9 | 2,079 GB / **$92.41** | 1,247 GB / **$50.83** |
| Screen share normal + host camera + audio | 194.4 | 1,944 GB / **$85.66** | 1,166 GB / **$46.78** |

### Fixed hosting (per week)

| Setup | Render | Atlas | Vercel | **Per week** |
|---|---|---|---|---|
| Lean (testing / pilot) | Starter $1.62 | M0 $0 | Hobby $0 | **$1.62** |
| Recommended for 300-student classes | Standard $5.77 | M0 $0 | Pro $4.62 | **$10.39** |

### Total per week (typical: normal screen share + audio, recommended hosting)

| Schedule | Bandwidth | Hosting | **Total / week** | ≈ per month | Per student / week |
|---|---|---|---|---|---|
| 5 classes × 2 h | $45.16 | $10.39 | **$55.55** | ≈ $241 | ≈ $0.19 |
| 3 classes × 2 h | $22.48 | $10.39 | **$32.87** | ≈ $142 | ≈ $0.11 |

Range with screen sharing, per week: 5 classes **$33.28** (poor-connection quality, lean hosting) to **$102.80** (good quality, recommended hosting); 3 classes **$16.00** to **$61.22**. Audio-only classes stay inside the free allowance: hosting only, **$1.62** lean or **$10.39** recommended.

**Biggest cost risk: student cameras.** With students' cameras on, every viewer pulls the visible tiles: 3 tiles ≈ **243 GB ($12.15) per class-hour**, a full page of 12 ≈ **972 GB ($48.60) per class-hour**. Keep "Students can turn on camera" off except briefly.

**Ways to cut cost:** screen share without the host camera; audio-only when slides aren't needed; per-viewer quality (simulcast, not built) would let weak connections pull less. Check actual usage in the Cloudflare dashboard after the first week, and set a billing alert.
