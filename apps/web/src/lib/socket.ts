import { io, Socket } from 'socket.io-client';
import { getSession } from './api';

let socket: Socket | null = null;

export function connectRealtime(onEvent: (event: string, data: unknown) => void): Socket | null {
  const session = getSession();
  if (!session?.accessToken) return null;

  if (socket) {
    socket.disconnect();
  }

  const baseUrl = import.meta.env.VITE_API_URL || window.location.origin;
  socket = io(`${baseUrl}/realtime`, {
    auth: { token: session.accessToken },
    transports: ['websocket', 'polling'],
  });

  const events = [
    'phone:updated',
    'phone:removed',
    'phone:qr',
    'network:master',
    'network:metrics',
    'message:new',
    'autoreply:completed',
    'notification:new',
    'billing:suspended',
    'billing:reactivated',
  ];

  for (const ev of events) {
    socket.on(ev, (data) => onEvent(ev, data));
  }

  return socket;
}

export function disconnectRealtime() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
