import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common';

// --- Enums ---

export const UserStatusSchema = z.enum(['ACTIVE', 'DISABLED']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const MemberRoleSchema = z.enum(['OWNER', 'ADMIN', 'OPERATOR', 'VIEWER']);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

// --- Normalization & Strength Schemas ---

export const EmailSchema = z.string().trim().toLowerCase().email().max(255);

export const PasswordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[0-9]/, 'Password must contain at least one digit')
  .regex(/[^a-zA-Z0-9]/, 'Password must contain at least one special character');

// --- User & Auth DTOs ---

export const UserSchema = z.object({
  id: UuidSchema,
  email: EmailSchema,
  fullName: z.string().trim().min(2).max(120),
  status: UserStatusSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type User = z.infer<typeof UserSchema>;

export const RegisterSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  fullName: z.string().trim().min(2).max(120),
});
export type RegisterInput = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().trim().min(20).max(512),
});
export type RefreshTokenRequest = z.infer<typeof RefreshTokenRequestSchema>;

export const LogoutRequestSchema = z.object({
  refreshToken: z.string().trim().min(20).max(512),
});
export type LogoutRequest = z.infer<typeof LogoutRequestSchema>;

export const LogoutResponseDataSchema = z.object({
  loggedOut: z.literal(true),
});
export type LogoutResponseData = z.infer<typeof LogoutResponseDataSchema>;

export const RemoveMemberResponseDataSchema = z.object({
  removed: z.literal(true),
});
export type RemoveMemberResponseData = z.infer<typeof RemoveMemberResponseDataSchema>;

export const AuthTokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
});
export type AuthTokens = z.infer<typeof AuthTokensSchema>;

export const AuthSessionResponseSchema = z.object({
  user: UserSchema,
  tokens: AuthTokensSchema,
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

// --- Organization Memberships ---

export const OrganizationMemberSchema = z.object({
  id: UuidSchema,
  organizationId: UuidSchema,
  userId: UuidSchema,
  role: MemberRoleSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type OrganizationMember = z.infer<typeof OrganizationMemberSchema>;

export const AddOrganizationMemberSchema = z.object({
  email: EmailSchema,
  role: MemberRoleSchema.default('VIEWER'),
});
export type AddOrganizationMemberInput = z.infer<typeof AddOrganizationMemberSchema>;

export const UpdateOrganizationMemberRoleSchema = z.object({
  role: MemberRoleSchema,
});
export type UpdateOrganizationMemberRoleInput = z.infer<typeof UpdateOrganizationMemberRoleSchema>;
