import { io, type Socket } from 'socket.io-client';
import { API_URL } from './api';

/** One authenticated socket. The server reads identity from this token only. */
export function connectSocket(token: string): Socket {
  return io(API_URL, {
    auth: { token },
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });
}

/** Emit with an acknowledgement, rejecting if the server never answers. */
export function emitAck<T>(socket: Socket, event: string, payload: unknown, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(timeoutMs).emit(event, payload, (error: Error | null, result: T) => {
      if (error) reject(new Error('The server did not respond. Check your connection.'));
      else resolve(result);
    });
  });
}
