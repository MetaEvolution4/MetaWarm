import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { AuthUser } from '../../common/decorators';

@WebSocketGateway({
  cors: {
    origin: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:8080')
      .split(',')
      .map((s) => s.trim()),
    credentials: true,
  },
  namespace: '/realtime',
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  constructor(private readonly jwtService: JwtService) {}

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ||
        (client.handshake.headers.authorization?.replace('Bearer ', '') as string | undefined);
      if (!token) {
        client.disconnect();
        return;
      }
      const user = await this.jwtService.verifyAsync<AuthUser>(token, {
        secret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret',
      });
      if (user.tenantId) {
        client.join(`tenant:${user.tenantId}`);
      }
      if (user.roleCode === 'SUPER_ADMIN' || user.roleCode === 'ADMIN') {
        client.join('admin');
      }
      client.join('network:public');
    } catch {
      client.disconnect();
    }
  }

  handleDisconnect(_client: Socket) {
    // Socket.IO cleans up room memberships automatically
  }

  emitToTenant(tenantId: string, event: string, payload: unknown) {
    if (!this.server) return;
    this.server.to(`tenant:${tenantId}`).emit(event, payload);
  }

  emitToAdmin(event: string, payload: unknown) {
    if (!this.server) return;
    this.server.to('admin').emit(event, payload);
  }

  emitNetworkMetrics(payload: unknown) {
    if (!this.server) return;
    this.server.to('network:public').emit('network:metrics', payload);
  }
}
