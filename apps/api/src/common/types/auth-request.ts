import type { MemberRole } from '@aquatrace/types';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  fullName: string;
}

export interface TenantContext {
  organizationId: string;
  role: MemberRole;
}

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string | undefined>;
  user?: AuthenticatedUser;
  tenant?: TenantContext;
}
