# 4. Roles & Permissions

## 4.1 Roles

| Capability | Host | Co-host | Student |
|---|:-:|:-:|:-:|
| Start / end session | ✅ | ❌ | ❌ |
| Appoint / remove co-hosts | ✅ | ❌ | ❌ |
| Publish mic, screen, camera | ✅ | ✅ | Only if permitted |
| Change room-wide switches | ✅ | ✅ | ❌ |
| Grant / revoke per-student permission | ✅ | ✅ | ❌ |
| Mute a participant | ✅ | ✅ (not the host) | ❌ |
| Remove a participant | ✅ | ✅ (not the host or co-hosts) | ❌ |
| Lock / unlock room | ✅ | ✅ | ❌ |
| Delete chat messages, slow mode, chat off | ✅ | ✅ | ❌ |
| View & export attendance | ✅ | ✅ | Own record only |
| Raise hand | n/a | n/a | ✅ |

## 4.2 Room-wide switches (per session)

| Switch | Default | Effect when off |
|---|---|---|
| `studentAudio` | **off** | Students cannot unmute |
| `studentVideo` | **off** | Students cannot turn on camera |
| `studentScreen` | **off** | Students cannot share screen |
| `studentChat` | **on** | Students cannot send chat messages |
| `slowModeSeconds` | 0 | Minimum gap between a student's messages |

A class stores `defaultPermissions`, which are copied into the session when it starts. The host can change them live.

## 4.3 Per-student overrides

A `PermissionGrant` can set `audio`, `video` or `screen` to `allow` or `deny` for one student, overriding the room-wide switch.

**Resolution rule** (one function, used everywhere):

```
canPublish(user, session, kind):
  role = member role of user in session.class
  if role in (host, cohost): return true
  if session.ended or user removed: return false
  grant = PermissionGrant(session, user)[kind]
  if grant == 'allow': return true
  if grant == 'deny':  return false
  return session.permissions[roomSwitchFor(kind)]
```

Typical flow: student raises hand → host clicks **"Allow to speak"** → `audio: allow` for that student → student can unmute → host clicks **"Done"** → grant cleared, student is force-muted.

## 4.4 Enforcement: server-side, not just UI

Hiding a button is not a permission. Enforcement happens at **three points**:

1. **Publish gate.** Every attempt to publish a track goes through `POST /media/push` on our backend. The backend runs `canPublish` before forwarding to Cloudflare. Without the Cloudflare app token, a browser cannot publish directly. A denied request returns `403 MEDIA_NOT_PERMITTED`.
2. **Revocation.** When a permission is revoked (switch turned off, grant removed, participant muted or removed), the backend:
   1. calls Cloudflare to **close the affected tracks** on that user's SFU session, which stops the media at the SFU;
   2. removes those tracks from the room's published-track list so nobody new subscribes;
   3. emits `media:force-stop` to the user (their client stops the local track and updates the UI) and `media:track-removed` to everyone else.
3. **Control events.** Every Socket.IO control event (`perm:set-room`, `participant:mute`, ...) re-checks the sender's role on the server. The client's claimed role is never trusted.

## 4.5 Removal

Removing a participant:
- closes their Cloudflare session and all their tracks,
- closes their attendance segment with `endReason: 'removed'`,
- disconnects their sockets for that session,
- adds them to a session-level block list so they cannot rejoin this session (the host can undo this).

## 4.6 Lock

When `locked` is true, new joins are refused (`ROOM_LOCKED`). People already inside are unaffected. Rejoins by students who were already in this session are **allowed** by default, so a dropped connection does not lock a student out. *(Configurable; confirm with stakeholders.)*
