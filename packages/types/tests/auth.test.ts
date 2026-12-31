import { describe, expect, it } from 'vitest';
import {
  AddOrganizationMemberSchema,
  EmailSchema,
  LoginSchema,
  PasswordSchema,
  RegisterSchema,
  UpdateOrganizationMemberRoleSchema,
} from '../src';

describe('Auth & membership contracts', () => {
  it('normalizes email addresses with trim and lowercase', () => {
    expect(EmailSchema.parse('  Alice.Smith@AquaTrace.IO  ')).toBe('alice.smith@aquatrace.io');

    const reg = RegisterSchema.parse({
      email: '  Admin@Example.COM ',
      password: 'StrongPassword!123',
      fullName: '  Admin User ',
    });
    expect(reg.email).toBe('admin@example.com');
    expect(reg.fullName).toBe('Admin User');

    const login = LoginSchema.parse({
      email: ' USER@Example.com ',
      password: 'any-password',
    });
    expect(login.email).toBe('user@example.com');
  });

  it('enforces password strength rules', () => {
    expect(() => PasswordSchema.parse('Short1!')).toThrow();
    expect(() => PasswordSchema.parse('alllowercase123!')).toThrow();
    expect(() => PasswordSchema.parse('ALLUPPERCASE123!')).toThrow();
    expect(() => PasswordSchema.parse('NoDigitsHere!!')).toThrow();
    expect(() => PasswordSchema.parse('NoSpecialChar123')).toThrow();
    expect(PasswordSchema.parse('ValidPass#2026')).toBe('ValidPass#2026');
  });

  it('validates membership DTOs and default role', () => {
    const member = AddOrganizationMemberSchema.parse({
      email: '  Operator@AquaTrace.IO ',
    });
    expect(member.email).toBe('operator@aquatrace.io');
    expect(member.role).toBe('VIEWER');

    expect(UpdateOrganizationMemberRoleSchema.parse({ role: 'ADMIN' }).role).toBe('ADMIN');
    expect(() => UpdateOrganizationMemberRoleSchema.parse({ role: 'SUPERADMIN' })).toThrow();
  });
});
