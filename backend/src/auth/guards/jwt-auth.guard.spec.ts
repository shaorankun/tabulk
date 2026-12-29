import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { LOCAL_DEFAULT_EMAIL } from '../auth-mode.js';
import { PrismaService } from '../../prisma/prisma.service.js';

function makeContext(req: Record<string, unknown> = {}) {
  return {
    getHandler: () => () => undefined,
    getClass: () => class Dummy {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  const reflector = {
    getAllAndOverride: vi.fn(),
  } as unknown as Reflector;

  const upsertMock = vi.fn();
  const prisma = {
    user: {
      upsert: upsertMock,
    },
  } as unknown as PrismaService;

  beforeEach(() => {
    vi.clearAllMocks();
    (reflector.getAllAndOverride as ReturnType<typeof vi.fn>).mockReturnValue(false);
    upsertMock.mockResolvedValue({
      id: 'local-user-1',
      email: LOCAL_DEFAULT_EMAIL,
    });
  });

  it('attaches the local default user when AUTH_DISABLED=true in non-production', async () => {
    const config = {
      get: vi.fn((key: string) => {
        if (key === 'AUTH_DISABLED') return 'true';
        if (key === 'NODE_ENV') return 'development';
        return undefined;
      }),
    } as unknown as ConfigService;
    const guard = new JwtAuthGuard(reflector, config, prisma);
    const req: Record<string, unknown> = {};

    const allowed = await guard.canActivate(makeContext(req));

    expect(allowed).toBe(true);
    expect(req.user).toEqual({ id: 'local-user-1', email: LOCAL_DEFAULT_EMAIL });
    expect(upsertMock).toHaveBeenCalledTimes(1);
  });

  it('refuses AUTH_DISABLED=true in production unless ALLOW_INSECURE_NO_AUTH=true', () => {
    const config = {
      get: vi.fn((key: string) => {
        if (key === 'AUTH_DISABLED') return 'true';
        if (key === 'NODE_ENV') return 'production';
        return undefined;
      }),
    } as unknown as ConfigService;

    expect(() => new JwtAuthGuard(reflector, config, prisma)).toThrow(
      /AUTH_DISABLED=true in production/,
    );
  });

  it('allows AUTH_DISABLED=true in production when ALLOW_INSECURE_NO_AUTH=true', async () => {
    const config = {
      get: vi.fn((key: string) => {
        if (key === 'AUTH_DISABLED') return 'true';
        if (key === 'NODE_ENV') return 'production';
        if (key === 'ALLOW_INSECURE_NO_AUTH') return 'true';
        return undefined;
      }),
    } as unknown as ConfigService;
    const guard = new JwtAuthGuard(reflector, config, prisma);
    const req: Record<string, unknown> = {};

    await expect(guard.canActivate(makeContext(req))).resolves.toBe(true);
    expect(req.user).toEqual({ id: 'local-user-1', email: LOCAL_DEFAULT_EMAIL });
  });

  it('allows @Public routes regardless of auth mode', () => {
    (reflector.getAllAndOverride as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const config = {
      get: vi.fn(() => 'false'),
    } as unknown as ConfigService;
    const guard = new JwtAuthGuard(reflector, config, prisma);

    expect(guard.canActivate(makeContext())).toBe(true);
    expect(upsertMock).not.toHaveBeenCalled();
  });
});
