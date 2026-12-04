/** Socket.IO room names, in one place so every module agrees on them. */

/** Everyone currently in a session. */
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** Host and co-hosts in a session: raised hands, staff-only notices. */
export const staffRoom = (sessionId: string) => `session:${sessionId}:staff`;

/** One user on all their tabs/devices. */
export const userChannel = (userId: string) => `user:${userId}`;
