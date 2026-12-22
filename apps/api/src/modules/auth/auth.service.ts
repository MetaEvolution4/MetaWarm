import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import {
  tenants,
  users,
  roles,
  plans,
  subscriptions,
  userSessions,
  eq,
  and,
  isNull,
} from '@metawarm/database';
import { DatabaseService } from '../../common/database.service';
import { CryptoService } from '../../common/crypto.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/decorators';
import {
  ConfirmPasswordResetDto,
  LoginDto,
  RegisterTenantDto,
} from './auth.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly cryptoService: CryptoService,
    private readonly auditService: AuditService,
  ) {}

  async registerTenant(dto: RegisterTenantDto, ipAddress?: string, userAgent?: string) {
    const cleanDoc = dto.documentNumber.replace(/\D/g, '');
    const existingEmail = await this.database.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, dto.email.toLowerCase()))
      .limit(1);
    if (existingEmail.length > 0) {
      throw new ConflictException('E-mail já cadastrado na plataforma');
    }

    const existingDoc = await this.database.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.documentNumber, cleanDoc))
      .limit(1);
    if (existingDoc.length > 0) {
      throw new ConflictException('CPF/CNPJ já cadastrado na plataforma');
    }

    const [ownerRole] = await this.database.db
      .select()
      .from(roles)
      .where(eq(roles.code, 'TENANT_OWNER'))
      .limit(1);
    if (!ownerRole) {
      throw new BadRequestException('Roles iniciais não configuradas. Execute db:seed.');
    }

    const requestedPlanCode = dto.planCode || 'STARTER';
    const [plan] = await this.database.db
      .select()
      .from(plans)
      .where(eq(plans.code, requestedPlanCode))
      .limit(1);
    if (!plan) {
      throw new BadRequestException(`Plano ${requestedPlanCode} não encontrado`);
    }

    const contractedNumbers = dto.contractedNumbers || 4;
    const now = new Date();
    const trialEnd = new Date(now.getTime() + plan.trialDays * 24 * 60 * 60 * 1000);
    const dueDateStr = trialEnd.toISOString().slice(0, 10);

    const passwordHash = await bcrypt.hash(dto.password, 12);

    const [tenant] = await this.database.db
      .insert(tenants)
      .values({
        legalName: dto.legalName,
        documentType: dto.documentType,
        documentNumber: cleanDoc,
        email: dto.email.toLowerCase(),
        phone: dto.phone,
        responsibleName: dto.responsibleName,
        registrationStatus: 'ACTIVE',
        financialStatus: plan.trialDays > 0 ? 'TRIAL' : 'CURRENT',
        contractedNumbers,
        dueDate: dueDateStr,
      })
      .returning();

    const [user] = await this.database.db
      .insert(users)
      .values({
        tenantId: tenant.id,
        roleId: ownerRole.id,
        name: dto.responsibleName,
        email: dto.email.toLowerCase(),
        passwordHash,
        isActive: true,
      })
      .returning();

    await this.database.db.insert(subscriptions).values({
      tenantId: tenant.id,
      planId: plan.id,
      quantityNumbers: contractedNumbers,
      status: plan.trialDays > 0 ? 'TRIAL' : 'ACTIVE',
      billingDay: Math.min(28, now.getDate()),
      trialEndsAt: plan.trialDays > 0 ? trialEnd : null,
      currentPeriodStart: now,
      currentPeriodEnd: trialEnd,
    });

    await this.auditService.log({
      tenantId: tenant.id,
      actorUserId: user.id,
      action: 'TENANT_REGISTERED',
      entityType: 'tenant',
      entityId: tenant.id,
      afterState: { legalName: tenant.legalName, plan: plan.code, contractedNumbers },
      ipAddress,
    });

    return this.createSessionTokens(user.id, user.email, user.name, tenant.id, ownerRole.code, ipAddress, userAgent);
  }

  async login(dto: LoginDto, ipAddress?: string, userAgent?: string) {
    const rows = await this.database.db
      .select({
        user: users,
        roleCode: roles.code,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.email, dto.email.toLowerCase()))
      .limit(1);

    if (rows.length === 0) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    const { user, roleCode } = rows[0];
    if (!user.isActive) {
      throw new UnauthorizedException('Usuário inativo');
    }

    const passwordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    if (user.twoFactorEnabled) {
      if (!dto.totpCode) {
        return { requiresTwoFactor: true };
      }
      if (!user.twoFactorSecretEnc) {
        throw new UnauthorizedException('Configuração 2FA corrompida');
      }
      const secret = this.cryptoService.decrypt(user.twoFactorSecretEnc);
      const validTotp = authenticator.verify({ token: dto.totpCode, secret });
      if (!validTotp) {
        throw new UnauthorizedException('Código 2FA inválido');
      }
    }

    await this.database.db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, user.id));

    await this.auditService.log({
      tenantId: user.tenantId,
      actorUserId: user.id,
      action: 'USER_LOGIN',
      entityType: 'user',
      entityId: user.id,
      ipAddress,
    });

    return this.createSessionTokens(
      user.id,
      user.email,
      user.name,
      user.tenantId,
      roleCode,
      ipAddress,
      userAgent,
    );
  }

  private async createSessionTokens(
    userId: string,
    email: string,
    name: string,
    tenantId: string | null,
    roleCode: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const refreshRaw = crypto.randomBytes(48).toString('hex');
    const refreshTokenHash = this.cryptoService.sha256(refreshRaw);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [session] = await this.database.db
      .insert(userSessions)
      .values({
        userId,
        tenantId,
        refreshTokenHash,
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        expiresAt,
      })
      .returning();

    const payload: AuthUser = {
      userId,
      email,
      name,
      tenantId,
      roleCode,
      sessionId: session.id,
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET || 'dev_access_secret',
      expiresIn: (process.env.JWT_ACCESS_EXPIRES_IN || '15m') as any,
    });

    return {
      requiresTwoFactor: false,
      accessToken,
      refreshToken: `${session.id}.${refreshRaw}`,
      user: payload,
    };
  }

  async refresh(refreshToken: string, ipAddress?: string, userAgent?: string) {
    const [sessionId, rawSecret] = refreshToken.split('.');
    if (!sessionId || !rawSecret) {
      throw new UnauthorizedException('Refresh token malformado');
    }

    const tokenHash = this.cryptoService.sha256(rawSecret);
    const [session] = await this.database.db
      .select()
      .from(userSessions)
      .where(
        and(
          eq(userSessions.id, sessionId),
          eq(userSessions.refreshTokenHash, tokenHash),
          isNull(userSessions.revokedAt),
        ),
      )
      .limit(1);

    if (!session || session.expiresAt < new Date()) {
      throw new UnauthorizedException('Sessão expirada ou revogada');
    }

    // Revoke old session (rotation)
    await this.database.db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(eq(userSessions.id, session.id));

    const [row] = await this.database.db
      .select({ user: users, roleCode: roles.code })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(eq(users.id, session.userId))
      .limit(1);

    if (!row || !row.user.isActive) {
      throw new UnauthorizedException('Usuário inválido');
    }

    return this.createSessionTokens(
      row.user.id,
      row.user.email,
      row.user.name,
      row.user.tenantId,
      row.roleCode,
      ipAddress,
      userAgent,
    );
  }

  async listSessions(userId: string) {
    return this.database.db
      .select({
        id: userSessions.id,
        ipAddress: userSessions.ipAddress,
        userAgent: userSessions.userAgent,
        createdAt: userSessions.createdAt,
        expiresAt: userSessions.expiresAt,
      })
      .from(userSessions)
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
  }

  async revokeSession(userId: string, sessionId: string) {
    await this.database.db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, userId)));
    return { revoked: true };
  }

  async revokeAllSessions(userId: string) {
    await this.database.db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
    return { revokedAll: true };
  }

  async setupTwoFactor(user: AuthUser) {
    const secret = authenticator.generateSecret();
    const otpauth = authenticator.keyuri(user.email, 'MetaWarm', secret);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauth);

    const encrypted = this.cryptoService.encrypt(secret);
    await this.database.db
      .update(users)
      .set({ twoFactorSecretEnc: encrypted })
      .where(eq(users.id, user.userId));

    return { qrCodeDataUrl, secret };
  }

  async enableTwoFactor(user: AuthUser, code: string) {
    const [dbUser] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);

    if (!dbUser?.twoFactorSecretEnc) {
      throw new BadRequestException('Inicie a configuração do 2FA antes de ativar');
    }

    const secret = this.cryptoService.decrypt(dbUser.twoFactorSecretEnc);
    if (!authenticator.verify({ token: code, secret })) {
      throw new BadRequestException('Código TOTP inválido');
    }

    await this.database.db
      .update(users)
      .set({ twoFactorEnabled: true })
      .where(eq(users.id, user.userId));

    await this.auditService.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: 'TWO_FACTOR_ENABLED',
      entityType: 'user',
      entityId: user.userId,
    });

    return { twoFactorEnabled: true };
  }

  async disableTwoFactor(user: AuthUser, code: string) {
    const [dbUser] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);

    if (!dbUser?.twoFactorEnabled || !dbUser.twoFactorSecretEnc) {
      return { twoFactorEnabled: false };
    }

    const secret = this.cryptoService.decrypt(dbUser.twoFactorSecretEnc);
    if (!authenticator.verify({ token: code, secret })) {
      throw new BadRequestException('Código TOTP inválido');
    }

    await this.database.db
      .update(users)
      .set({ twoFactorEnabled: false, twoFactorSecretEnc: null })
      .where(eq(users.id, user.userId));

    return { twoFactorEnabled: false };
  }

  async requestPasswordReset(email: string) {
    const [dbUser] = await this.database.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1);

    if (!dbUser) {
      // Do not reveal account existence
      return { message: 'Se o e-mail existir, enviaremos instruções de recuperação.' };
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = this.cryptoService.sha256(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await this.database.db
      .update(users)
      .set({ passwordResetTokenHash: tokenHash, passwordResetExpiresAt: expiresAt })
      .where(eq(users.id, dbUser.id));

    return {
      message: 'Se o e-mail existir, enviaremos instruções de recuperação.',
      ...(process.env.NODE_ENV !== 'production' ? { devResetToken: rawToken } : {}),
    };
  }

  async confirmPasswordReset(dto: ConfirmPasswordResetDto) {
    const tokenHash = this.cryptoService.sha256(dto.token);
    const [dbUser] = await this.database.db
      .select()
      .from(users)
      .where(
        and(
          eq(users.email, dto.email.toLowerCase()),
          eq(users.passwordResetTokenHash, tokenHash),
        ),
      )
      .limit(1);

    if (!dbUser || !dbUser.passwordResetExpiresAt || dbUser.passwordResetExpiresAt < new Date()) {
      throw new BadRequestException('Token de recuperação inválido ou expirado');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.database.db
      .update(users)
      .set({
        passwordHash,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
      })
      .where(eq(users.id, dbUser.id));

    await this.revokeAllSessions(dbUser.id);
    return { reset: true };
  }

  async getProfile(user: AuthUser) {
    const [dbUser] = await this.database.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        tenantId: users.tenantId,
        twoFactorEnabled: users.twoFactorEnabled,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);

    let tenant = null;
    if (user.tenantId) {
      const [t] = await this.database.db
        .select()
        .from(tenants)
        .where(eq(tenants.id, user.tenantId))
        .limit(1);
      tenant = t ?? null;
    }

    return {
      user: { ...dbUser, roleCode: user.roleCode },
      tenant,
    };
  }

  async requestLgpdErasure(user: AuthUser, ipAddress?: string) {
    if (!user.tenantId) {
      throw new BadRequestException('Exclusão LGPD aplica-se apenas a contas de clientes');
    }
    const anonymizedEmail = `anon_${user.userId.slice(0, 8)}@deleted.metawarm.local`;
    await this.database.db
      .update(users)
      .set({
        name: 'Usuário Removido (LGPD)',
        email: anonymizedEmail,
        isActive: false,
        twoFactorEnabled: false,
        twoFactorSecretEnc: null,
      })
      .where(eq(users.id, user.userId));

    await this.revokeAllSessions(user.userId);
    await this.auditService.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: 'LGPD_PERSONAL_DATA_ERASURE',
      entityType: 'user',
      entityId: user.userId,
      ipAddress,
    });

    return { erased: true, message: 'Dados pessoais anonimizados conforme LGPD.' };
  }
}
