import { randomBytes } from 'node:crypto';
import { ExecutionContext, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { PrismaService } from '../../prisma/prisma.service.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import {
  assertSafeAuthMode,
  isAuthDisabled,
  LOCAL_DEFAULT_EMAIL,
} from '../auth-mode.js';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  private cachedLocalUser: { id: string; email: string } | null = null;

  constructor(
    private reflector: Reflector,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    super();
    assertSafeAuthMode(this.config);
  }

  canActivate(context: ExecutionContext) {
    // Route has @Public() → skip JWT, always allow
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    if (isAuthDisabled(this.config) && this.prisma) {
      return this.activateLocalUser(context);
    }

    return super.canActivate(context);
  }

  private async activateLocalUser(context: ExecutionContext): Promise<boolean> {
    if (!this.cachedLocalUser && this.prisma) {
      const user = await this.prisma.user.upsert({
        where: { email: LOCAL_DEFAULT_EMAIL },
        update: {},
        create: {
          email: LOCAL_DEFAULT_EMAIL,
          // Random unguessable value so this account cannot be signed into via /auth/login.
          password: `!disabled:${randomBytes(32).toString('hex')}`,
        },
        select: { id: true, email: true },
      });
      this.cachedLocalUser = user;
    }
    const req = context.switchToHttp().getRequest<{ user?: { id: string; email: string } }>();
    req.user = this.cachedLocalUser!;
    return true;
  }
}
