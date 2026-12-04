# 1. Product Requirements

## 1.1 Problem

Lecturers need to run live online classes for large cohorts (500+ students) and know, reliably, **who attended and for how long**. Generic meeting tools either cap room size, charge per seat, or reset a student's time when their connection drops, which unfairly marks students on poor networks as absent.

## 1.2 Users

| User | Description |
|---|---|
| **Host** | The lecturer who owns the class. Full control of the room. |
| **Co-host** | Assistant lecturer or TA appointed by the host. Same room controls as the host, except they cannot remove the host or end the class. |
| **Student** | Attends classes. Receives audio and screen share; can only speak, show video or share screen when allowed. |

There is **no platform admin**. Everyone signs up the same way, and **any user can create a class** and become its host. Host, co-host and student are roles **per class**, not account types.

## 1.3 Core requirements (v1)

### Accounts
- **R1.** Sign-up collects **full name, department, matric number**, email and password. All are required for every user.
- **R2.** Matric number is **unique** across the platform, stored normalised (trimmed, upper-case) and must match the institutional format, e.g. `LCU/UG/23/25792` (see §1.7).
- **R2a.** Department is chosen from a **hardcoded list** in one config file. There is no admin screen to manage it.
- **R3.** Login with email (or matric number) and password; JWT session.

### Classes & rooms
- **R4.** **Any user** can create a class and becomes its host. The class gets a shareable join code/link.
- **R5.** A host **starts** a live session and **ends** it. Students may wait in the lobby before the host starts. Attendance belongs to a session, and **lobby time counts** (see R19a).
- **R6.** A room supports **at least 500 concurrent participants**.
- **R7.** The host can appoint and remove **co-hosts**.

### Media
- **R8.** The host and co-hosts can publish **audio**, **screen share** and optionally **camera**.
- **R9.** Students are **receive-only by default**: no camera, no mic.
- **R10.** The host controls room-wide switches: **students may turn on video / unmute / share screen**. All default off.
- **R11.** The host can grant or revoke these permissions **for an individual student** (e.g. after a raised hand).
- **R12.** Revoking a permission **stops the student's media immediately**. The server enforces it; the UI only reflects it.
- **R13.** The host can **mute any participant**, **remove** a participant, and **lock** the room against new joins.
- **R14.** Students can **raise hand**; host and co-hosts see a queue.

### Chat
- **R15.** Room-wide text chat, persisted per session, with history on join.
- **R16.** The host can turn chat off for students, enable slow mode, and delete messages.
- **R17.** Per-user rate limiting so 500 people cannot flood the room.

### Attendance
- **R18.** Attendance is recorded **automatically** on join. No roll call.
- **R19.** Time in class is **cumulative across leave/rejoin**. Rejoining continues the total and never resets it.
- **R19a.** Time spent **waiting in the lobby before the host starts counts** towards attendance.
- **R20.** Dropped connections (crashed tab, lost network) are detected and closed fairly within ~1 minute.
- **R21.** Multiple tabs/devices for the same student count as presence **once**, not double.
- **R22.** The host can view and **export (CSV)**: name, matric number, department, first joined, last left, total minutes, % of session attended, number of rejoins. There is **no automatic Present/Absent status**; the lecturer judges from the minutes and %.

## 1.4 Non-functional requirements

| Area | Target |
|---|---|
| Room size | 500 concurrent, design headroom to ~1,000 |
| Join time | < 5 s from click to hearing the host on a normal connection |
| Audio latency | < 500 ms host-to-student |
| Restrictive networks | Must work behind symmetric NAT / campus firewalls (TURN over TLS/443) |
| Attendance accuracy | Within ±1 minute of true presence per student per session |
| Security | Media permissions enforced server-side; secrets never shipped to the browser |
| Browsers | Current Chrome, Edge, Firefox, Safari (desktop + mobile) |

## 1.5 Out of scope for v1

- Recording of classes (Cloudflare SFU has no built-in recording; revisit in a later phase)
- **Class summary text** (a written summary of the whole class). Planned for a later phase; see [Build plan → Phase 9](08-BUILD-PLAN.md#phase-9-later-class-summary-text)
- Breakout rooms
- Polls / quizzes
- Whiteboard
- Native mobile apps (mobile web only)
- Grading / LMS integration

## 1.6 Decisions on the original open questions (2026-12-04)

| # | Question | Answer |
|---|---|---|
| 1 | Who can create classes? | **Any user.** One sign-up path for everyone; no staff accounts, no admin. |
| 2 | Departments | **Hardcoded list** in a config file. Placeholder values until the real list is supplied. |
| 3 | Matric number format | Example: **`LCU/UG/23/25792`**. The year and the length of the last number vary (see §1.7). |
| 4 | Present/Absent threshold | **No status.** Export shows minutes and % only. |
| 5 | Does lobby time count? | **Yes.** Counting starts when the student joins, even before the host starts. |
| 6 | Product name | **ClassConnect** (rename any time). |

## 1.7 Matric number format

Example: `LCU/UG/23/25792`. Input is accepted in any case (`lcu/ug/23/25792`), then trimmed and upper-cased before validation and storage.

| Part | Example | Rule |
|---|---|---|
| Institution | `LCU` | Fixed |
| Programme | `UG` | Letters (2–4), pending confirmation (see below) |
| Entry year | `23` | 2 digits, varies |
| Number | `25792` | Digits, **length varies** (accept 3–6) |

Working pattern: `^LCU/[A-Z]{2,4}/\d{2}/\d{3,6}$`, kept in the same config file as the department list so it can be tightened without code changes.

## 1.8 Still open

1. **Matric format:** the owner said "something else" also varies, beyond the year and last number. Need to know which part (e.g. is the programme `UG` sometimes different, or is there an extra segment?). Until then the pattern stays lenient on the programme part.
2. ~~**Department list**~~: set on 2026-12-04 to Computer Science (CSC), Software Engineering (SEN), Computer and Information Science (CIS), Computer and Electronics Engineering (CEE); added later the same day: Cybersecurity (CYB), Computer Science and Economics (CSE), Information Technology (IFT), Information Systems (IFS). Full official names to be confirmed.
