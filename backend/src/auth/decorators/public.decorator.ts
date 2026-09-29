import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Marks a route as public — JwtAuthGuard skips it, no token required.
 * Used by /auth/register and /auth/login.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
