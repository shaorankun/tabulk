import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Đánh dấu một route là public — JwtAuthGuard sẽ bỏ qua, không yêu cầu token.
 * Dùng cho /auth/register và /auth/login.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
