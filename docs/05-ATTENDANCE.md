# 5. Attendance

## 5.1 Goal

Measure **how long each student was actually in the class**, automatically:

- **Leaving and rejoining continues the total.** It never resets.
- Crashed tabs and dropped networks are detected and closed fairly.
- Two tabs or devices for the same student count **once**.
- Time counts from the moment a student joins, **including the lobby before the host starts**, until they leave or the session ends.

## 5.2 Model: presence segments

Presence is stored as a list of **segments** (continuous stretches in the room). The total is the sum of the segments.

```
Session:    09:00 ───────────────────────────────────────── 10:00
Student A:  [09:02 ─────── 09:20]      [09:25 ────────────── 10:00]
              segment 1 (18 min)          segment 2 (35 min)
Total = 53 min of 60 = 88%   joinCount = 2
```

Two collections work together (see [Data model](03-DATA-MODEL.md)):
- `AttendanceSegment`: the audit trail, one row per stretch.
- `AttendanceRecord`: the running total per student per session, fast to read for the live panel and export.

## 5.3 Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Absent
    Absent --> Present: first socket joins (activeConnections 0→1)<br/>open segment, set openSince
    Present --> Present: extra tab joins (1→2)<br/>no new segment
    Present --> Present: one tab closes (2→1)<br/>segment stays open
    Present --> Absent: last socket leaves (1→0)<br/>close segment, add to totalSeconds
    Present --> Absent: no heartbeat for 60 s<br/>close at lastHeartbeatAt
    Present --> Absent: removed by host
    Present --> Ended: host ends session<br/>close at endedAt
    Absent --> Ended: host ends session
    Ended --> [*]
```

### Events and what they do

| Event | Action |
|---|---|
| **Join** (socket joins the session room, lobby or live) | Upsert `AttendanceRecord`. Increment `activeConnections`. If it went **0 → 1**: create an open `AttendanceSegment`, set `openSince = now`, `joinCount += 1`, set `firstJoinedAt` if empty. |
| **Heartbeat** (every 20 s from each socket) | Set `lastHeartbeatAt = now`. |
| **Leave / disconnect** | Decrement `activeConnections`. If it went **1 → 0**: close the open segment at `now`, `totalSeconds += now − openSince`, `openSince = null`, `lastLeftAt = now`. |
| **Sweeper** (every 30 s) | Find records with `openSince != null` and `lastHeartbeatAt < now − 60 s`. Close at **`lastHeartbeatAt`**, not `now`, so a crashed tab is not credited with time the student wasn't there. Reset `activeConnections = 0`. `endReason: 'timeout'`. |
| **Removed by host** | Close at `now`, `endReason: 'removed'`. |
| **Session end** | Close every open segment at `endedAt`, `endReason: 'session_end'`. |
| **Backend restart** | On boot, for every `live` session, run the sweeper immediately. Any segment whose heartbeats stopped during the outage closes at its last heartbeat. Clients reconnect and open fresh segments. |

All counter changes use **atomic MongoDB updates** (`$inc`, conditional `findOneAndUpdate`) so two tabs connecting at the same moment cannot open two segments. The partial unique index on open segments is a second safety net.

### Before the host starts (lobby)

Lobby time **counts** (PRD R19a). The first member to open the class's lobby creates a session in `waiting` status (`openedAt = now`), and every student's segment opens on join, before the host presses Start. When the host starts, the session becomes `live`; open segments simply continue, so there is no break at the start.

## 5.4 Live total

```
liveSeconds  = totalSeconds + (openSince ? now − openSince : 0)
lobbySeconds = portion of liveSeconds that falls before startedAt
classLength  = min(now, endedAt) − startedAt
percent      = min(100%, liveSeconds / classLength)
```

The percentage uses the **taught class length** (host start → end) as the denominator, capped at 100%. If it used lobby opening time, one student arriving very early would lower everyone else's %. Lobby minutes are still included in the total and also shown separately.

The host's attendance panel computes this every few seconds from the records. There is no write on every tick.

## 5.5 Export (CSV)

One row per student who joined at least once:

| Column | Source |
|---|---|
| Full name | record snapshot |
| Matric number | record snapshot |
| Department | record snapshot |
| First joined | `firstJoinedAt` |
| Last left | `lastLeftAt` (or "still in class") |
| Total minutes | `totalSeconds / 60`, 1 decimal (includes lobby) |
| Lobby minutes | Time before the host started |
| % of session | as above |
| Times joined | `joinCount` |

There is **no Present/Absent column** (PRD decision 4). The lecturer judges from minutes and %.

The export also offers the **segment detail** (every join/leave with reason) for disputes, e.g. "I was there but my network dropped".

## 5.6 Edge cases

| Case | Behaviour |
|---|---|
| Network blip < 60 s, socket reconnects | Socket.IO reconnects; if the old socket's disconnect was processed, a short gap appears (a new segment). If it reconnects before the server notices, no gap. Either way the total is fair. |
| Student on two devices | `activeConnections` = 2, one segment. Time counts once. |
| Student's phone sleeps | Heartbeats stop, sweeper closes at last heartbeat. Waking reconnects and opens a new segment. |
| Host ends session, student never left | Closed at `endedAt`. |
| Host never starts | A `waiting` session with no host start for **3 hours** (configurable) is closed as `cancelled`; segments close at that moment. Records are kept and visible to the host, marked "class not started". |
| Student waits in lobby, leaves before host starts | Counted as lobby minutes; % of session is 0 until the class starts. |
| Host or co-host attendance | Recorded the same way (useful evidence the class ran), and labelled in the export. |
| Clock skew | All timestamps come from the **server** clock. Client time is never used. |

## 5.7 Tests that must exist

- Join → leave → rejoin → total equals the sum of both segments.
- Two tabs join, one leaves → still present, one segment.
- No heartbeat → sweeper closes at last heartbeat, not at sweep time.
- Join in the lobby before start → counting begins at join; segment continues unbroken through host start; lobby minutes reported separately.
- % uses host start → end as denominator and never exceeds 100%.
- Waiting session with no host start → cancelled after the timeout, segments closed.
- Session end closes all open segments at `endedAt`.
- Concurrent duplicate joins → exactly one open segment.
- Backend restart mid-session → totals remain correct.
