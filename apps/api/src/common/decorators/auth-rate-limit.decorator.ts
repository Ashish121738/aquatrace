import { SetMetadata } from '@nestjs/common';

export const AUTH_RATE_LIMIT_KEY = 'isAuthRateLimit';
export const AuthRateLimit = () => SetMetadata(AUTH_RATE_LIMIT_KEY, true);
