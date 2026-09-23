import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GroupsService } from './groups.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('GroupsService.split', () => {
  let service: GroupsService;
  let http: { post: ReturnType<typeof vi.fn> };

  const session = { id: 's1', name: 'S1', userId: 'u1', createdAt: new Date(), updatedAt: new Date() };
  const group = {
    id: 'g1', name: 'G1', sessionId: 's1', createdAt: new Date(),
    session,
  };
  const sessionWithGroups = { ...session, groups: [] };

  const prisma = {
    group: { findUnique: vi.fn(), create: vi.fn(), count: vi.fn() },
    tab: { update: vi.fn() },
    $queryRaw: vi.fn(),
  };

  const sessionsSvc = { findOne: vi.fn().mockResolvedValue(sessionWithGroups) };

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        GroupsService,
        { provide: PrismaService, useValue: prisma },
        { provide: SessionsService, useValue: sessionsSvc },
        { provide: HttpService, useValue: { post: vi.fn() } },
        { provide: ConfigService, useValue: { get: vi.fn().mockReturnValue('http://localhost:8000') } },
      ],
    }).compile();
    service = moduleRef.get(GroupsService);
    http = moduleRef.get(HttpService);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([
      { id: 't1', title: 'Prisma schema', vector: '[0.1,0.0]' },
      { id: 't2', title: 'NestJS helper', vector: '[0.2,0.0]' },
      { id: 't3', title: 'React hooks', vector: '[1.0,1.0]' },
      { id: 't4', title: 'Vue guide', vector: '[1.1,1.0]' },
    ]);
    (http.post as ReturnType<typeof vi.fn>).mockReturnValue(of({ data: { labels: [0, 0, 1, 1], names: ['schema', 'hooks'] } }));
  });

  it('tạo group mới + move tab label=1, trả session', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    prisma.group.create.mockResolvedValue({ id: 'g2', name: 'hooks', sessionId: 's1' });

    const result = await service.split('g1', 'u1');

    expect(prisma.group.create).toHaveBeenCalledWith({
      data: { name: 'hooks', sessionId: 's1' },
    });
    expect(prisma.tab.update).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenCalledWith(
      'http://localhost:8000/cluster',
      expect.objectContaining({ vectors: expect.any(Array), titles: expect.any(Array) }),
    );
    expect(result.id).toBe('s1');
  });

  it('< 2 tab có embedding → ConflictException', async () => {
    prisma.group.findUnique.mockResolvedValue(group);
    prisma.$queryRaw.mockResolvedValue([{ id: 't1', title: 'x', vector: '[0,0]' }]);
    await expect(service.split('g1', 'u1')).rejects.toMatchObject({
      status: 409,
    });
  });

  it('group không tồn tại → NotFoundException', async () => {
    prisma.group.findUnique.mockResolvedValue(null);
    await expect(service.split('g1', 'u1')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('không phải owner → ForbiddenException', async () => {
    prisma.group.findUnique.mockResolvedValue({ ...group, session: { ...session, userId: 'other' } });
    await expect(service.split('g1', 'u1')).rejects.toMatchObject({
      status: 403,
    });
  });
});