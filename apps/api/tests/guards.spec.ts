import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { TenantGuard } from '../src/common/guards/tenant.guard';
import type { AuthenticatedRequest } from '../src/common/types/auth-request';
import type { PrismaService } from '../src/prisma/prisma.service';

const ORG_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '11111111-1111-4111-8111-111111111111';

function createContext(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('TenantGuard & RolesGuard Unit Tests', () => {
  it('TenantGuard rejects missing user, invalid UUID, non-member, and non-ACTIVE org', async () => {
    const mockPrisma = {
      organizationMember: {
        findUnique: async () => null,
      },
    } as unknown as PrismaService;
    const guard = new TenantGuard(mockPrisma);

    await expect(guard.canActivate(createContext({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );

    await expect(
      guard.canActivate(
        createContext({
          headers: {},
          params: { organizationId: 'not-a-uuid' },
          user: { userId: USER_ID, email: 'u@test.io', fullName: 'User' },
        }),
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      guard.canActivate(
        createContext({
          headers: {},
          params: { organizationId: ORG_ID },
          user: { userId: USER_ID, email: 'u@test.io', fullName: 'User' },
        }),
      ),
    ).rejects.toThrow(ForbiddenException);

    const suspendedPrisma = {
      organizationMember: {
        findUnique: async () => ({
          role: 'OWNER',
          organization: { status: 'SUSPENDED' },
        }),
      },
    } as unknown as PrismaService;
    const suspendedGuard = new TenantGuard(suspendedPrisma);

    await expect(
      suspendedGuard.canActivate(
        createContext({
          headers: {},
          params: { organizationId: ORG_ID },
          user: { userId: USER_ID, email: 'u@test.io', fullName: 'User' },
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('TenantGuard rejects ARCHIVED organization with 403 ForbiddenException', async () => {
    const archivedPrisma = {
      organizationMember: {
        findUnique: async () => ({
          role: 'OWNER',
          organization: { status: 'ARCHIVED' },
        }),
      },
    } as unknown as PrismaService;
    const archivedGuard = new TenantGuard(archivedPrisma);

    await expect(
      archivedGuard.canActivate(
        createContext({
          headers: {},
          params: { organizationId: ORG_ID },
          user: { userId: USER_ID, email: 'u@test.io', fullName: 'User' },
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('TenantGuard attaches tenant context for ACTIVE organization member', async () => {
    const mockPrisma = {
      organizationMember: {
        findUnique: async () => ({
          role: 'OPERATOR',
          organization: { status: 'ACTIVE' },
        }),
      },
    } as unknown as PrismaService;
    const guard = new TenantGuard(mockPrisma);
    const req: AuthenticatedRequest = {
      headers: {},
      params: { organizationId: ORG_ID },
      user: { userId: USER_ID, email: 'u@test.io', fullName: 'User' },
    };

    expect(await guard.canActivate(createContext(req))).toBe(true);
    expect(req.tenant).toEqual({ organizationId: ORG_ID, role: 'OPERATOR' });
  });

  it('RolesGuard enforces @Roles metadata and tenant context', () => {
    const noRolesReflector = {
      getAllAndOverride: () => undefined,
    } as unknown as Reflector;
    const noRolesGuard = new RolesGuard(noRolesReflector);
    expect(noRolesGuard.canActivate(createContext({ headers: {} }))).toBe(true);

    const adminReflector = {
      getAllAndOverride: () => ['OWNER', 'ADMIN'],
    } as unknown as Reflector;
    const rolesGuard = new RolesGuard(adminReflector);

    expect(() => rolesGuard.canActivate(createContext({ headers: {} }))).toThrow(
      ForbiddenException,
    );

    expect(() =>
      rolesGuard.canActivate(
        createContext({
          headers: {},
          tenant: { organizationId: ORG_ID, role: 'VIEWER' },
        }),
      ),
    ).toThrow(ForbiddenException);

    expect(
      rolesGuard.canActivate(
        createContext({
          headers: {},
          tenant: { organizationId: ORG_ID, role: 'ADMIN' },
        }),
      ),
    ).toBe(true);
  });
});
