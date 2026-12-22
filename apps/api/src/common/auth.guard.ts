import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY, ROLES_KEY, AuthUser } from './decorators';
import { DatabaseService } from './database.service';
import { userSessions, eq, and, isNull } from '@metawarm/database';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private readonly database: DatabaseService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers['authorization'] as string | undefined;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Token de autenticação ausente');
    }

    const token = authHeader.slice(7);
    let payload: AuthUser;
    try {
      payload = await this.jwtService.verifyAsync<AuthUser>(token, {
        secret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret',
      });
    } catch {
      throw new UnauthorizedException('Token inválido ou expirado');
    }

    // Verify session has not been revoked
    if (payload.sessionId) {
      const activeSession = await this.database.db
        .select({ id: userSessions.id })
        .from(userSessions)
        .where(and(eq(userSessions.id, payload.sessionId), isNull(userSessions.revokedAt)))
        .limit(1);
      if (activeSession.length === 0) {
        throw new UnauthorizedException('Sessão revogada. Faça login novamente.');
      }
    }

    request.user = payload;

    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(payload.roleCode)) {
      throw new ForbiddenException('Permissão insuficiente para esta operação');
    }

    return true;
  }
}
