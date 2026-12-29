import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';

describe('AuthService', () => {
  const prisma = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
  };
  const jwt = {
    sign: vi.fn().mockReturnValue('signed-jwt'),
  };
  let service: AuthService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AuthService(prisma as unknown as PrismaService, jwt as unknown as JwtService);
  });

  it('registers a new user with a hashed password and returns an access token', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(async ({ data }: { data: { email: string; password: string } }) => ({
      id: 'u1',
      email: data.email,
      password: data.password,
    }));

    const res = await service.register('dev@tabulk.app', 'secret123');

    expect(res).toEqual({ accessToken: 'signed-jwt' });
    const createdData = prisma.user.create.mock.calls[0][0].data as { email: string; password: string };
    expect(createdData.email).toBe('dev@tabulk.app');
    expect(createdData.password).not.toBe('secret123');
    expect(await bcrypt.compare('secret123', createdData.password)).toBe(true);
    expect(jwt.sign).toHaveBeenCalledWith({ sub: 'u1', email: 'dev@tabulk.app' });
  });

  it('rejects registration when email is already registered', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'dev@tabulk.app' });
    await expect(service.register('dev@tabulk.app', 'secret123')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('logs in with valid credentials and returns an access token', async () => {
    const hash = await bcrypt.hash('secret123', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'dev@tabulk.app',
      password: hash,
    });

    const res = await service.login('dev@tabulk.app', 'secret123');
    expect(res).toEqual({ accessToken: 'signed-jwt' });
    expect(jwt.sign).toHaveBeenCalledWith({ sub: 'u1', email: 'dev@tabulk.app' });
  });

  it('rejects login when user is missing or password is wrong', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(service.login('missing@tabulk.app', 'secret123')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    const hash = await bcrypt.hash('right-pass', 4);
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u1',
      email: 'dev@tabulk.app',
      password: hash,
    });
    await expect(service.login('dev@tabulk.app', 'wrong-pass')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('normalizes email and maps Prisma P2002 to ConflictException on register', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockRejectedValueOnce({ code: 'P2002' });

    await expect(service.register('  DEV@Tabulk.App  ', 'secret123')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'dev@tabulk.app' },
    });
  });
});
