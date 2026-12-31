import * as crypto from 'node:crypto';
import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type {
  AuthSessionResponse,
  AuthTokens,
  LoginInput,
  RegisterInput,
  User,
} from '@aquatrace/types';
import * as argon2 from 'argon2';
import * as jwt from 'jsonwebtoken';
import { APP_ENV } from '../config/env.module';
import type { AppEnv } from '../config/env.schema';
import { PrismaService } from '../prisma/prisma.service';

interface DbUserRow {
  id: string;
  email: string;
  fullName: string;
  status: 'ACTIVE' | 'DISABLED';
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async register(input: RegisterInput): Promise<AuthSessionResponse> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'An account with this email already exists.',
      });
    }

    const passwordHash = await this.hashPassword(input.password);
    const rawRefreshToken = this.generateOpaqueToken();
    const tokenHash = this.hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();
    const refreshExpiresAt = this.computeRefreshExpiry();

    const user = await this.prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email,
          passwordHash,
          fullName: input.fullName.trim(),
          status: 'ACTIVE',
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await tx.refreshToken.create({
        data: {
          userId: createdUser.id,
          familyId,
          tokenHash,
          expiresAt: refreshExpiresAt,
        },
      });

      return createdUser;
    });

    const tokens = this.buildAuthTokens(user.id, user.email, rawRefreshToken);
    return {
      user: this.serializeUser(user),
      tokens,
    };
  }

  async login(input: LoginInput): Promise<AuthSessionResponse> {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        fullName: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: 'ACCOUNT_DISABLED',
        message: 'User account is disabled.',
      });
    }

    const passwordValid = await argon2.verify(user.passwordHash, input.password);
    if (!passwordValid) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    const rawRefreshToken = this.generateOpaqueToken();
    const tokenHash = this.hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash,
        expiresAt: this.computeRefreshExpiry(),
      },
    });

    const tokens = this.buildAuthTokens(user.id, user.email, rawRefreshToken);
    return {
      user: this.serializeUser(user),
      tokens,
    };
  }

  async refresh(rawRefreshToken: string): Promise<AuthSessionResponse> {
    const tokenHash = this.hashToken(rawRefreshToken);
    const newRawToken = this.generateOpaqueToken();
    const newTokenHash = this.hashToken(newRawToken);
    const newTokenId = crypto.randomUUID();
    const refreshExpiresAt = this.computeRefreshExpiry();
    const now = new Date();

    const outcome = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              fullName: true,
              status: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
      });

      if (!existing) {
        return { kind: 'INVALID' as const };
      }

      if (existing.user.status !== 'ACTIVE') {
        return { kind: 'DISABLED' as const };
      }

      if (existing.revokedAt !== null) {
        await tx.refreshToken.updateMany({
          where: {
            familyId: existing.familyId,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            revokedReason: 'REUSE_DETECTED',
          },
        });
        return { kind: 'REUSE_DETECTED' as const };
      }

      if (existing.expiresAt <= now) {
        await tx.refreshToken.updateMany({
          where: {
            id: existing.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            revokedReason: 'EXPIRED',
          },
        });
        return { kind: 'EXPIRED' as const };
      }

      const rotated = await tx.refreshToken.updateMany({
        where: {
          id: existing.id,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
          revokedReason: 'ROTATED',
          replacedByTokenId: newTokenId,
        },
      });

      if (rotated.count !== 1) {
        await tx.refreshToken.updateMany({
          where: {
            familyId: existing.familyId,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            revokedReason: 'CONCURRENT_REUSE_DETECTED',
          },
        });
        return { kind: 'REUSE_DETECTED' as const };
      }

      await tx.refreshToken.create({
        data: {
          id: newTokenId,
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: newTokenHash,
          expiresAt: refreshExpiresAt,
        },
      });

      return {
        kind: 'OK' as const,
        user: existing.user,
      };
    });

    if (outcome.kind === 'INVALID') {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Refresh token is invalid.',
      });
    }
    if (outcome.kind === 'DISABLED') {
      throw new UnauthorizedException({
        code: 'ACCOUNT_DISABLED',
        message: 'User account is disabled.',
      });
    }
    if (outcome.kind === 'EXPIRED') {
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_EXPIRED',
        message: 'Refresh token has expired.',
      });
    }
    if (outcome.kind === 'REUSE_DETECTED') {
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_REUSE_DETECTED',
        message: 'Refresh token reuse detected. Session has been revoked.',
      });
    }

    const tokens = this.buildAuthTokens(outcome.user.id, outcome.user.email, newRawToken);
    return {
      user: this.serializeUser(outcome.user),
      tokens,
    };
  }

  async logout(rawRefreshToken: string, userId: string): Promise<{ loggedOut: true }> {
    const tokenHash = this.hashToken(rawRefreshToken);
    const existing = await this.prisma.refreshToken.findFirst({
      where: {
        tokenHash,
        userId,
      },
      select: {
        familyId: true,
      },
    });

    if (existing) {
      await this.prisma.refreshToken.updateMany({
        where: {
          familyId: existing.familyId,
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
          revokedReason: 'LOGOUT',
        },
      });
    }

    return { loggedOut: true };
  }

  async getMe(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: 'ACCOUNT_DISABLED_OR_INVALID',
        message: 'User account is disabled or does not exist.',
      });
    }

    return this.serializeUser(user);
  }

  private async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
  }

  private generateOpaqueToken(): string {
    return crypto.randomBytes(48).toString('base64url');
  }

  private hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  private computeRefreshExpiry(): Date {
    const ttlMs = this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
    return new Date(Date.now() + ttlMs);
  }

  private buildAuthTokens(userId: string, email: string, rawRefreshToken: string): AuthTokens {
    const accessToken = jwt.sign({ email }, this.env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      issuer: this.env.JWT_ISSUER,
      audience: this.env.JWT_AUDIENCE,
      subject: userId,
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresInSeconds: this.env.JWT_ACCESS_TTL_SECONDS,
    };
  }

  private serializeUser(user: DbUserRow): User {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }
}
