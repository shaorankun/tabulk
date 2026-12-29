import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SearchService } from './search.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';

describe('SearchService', () => {
  let service: SearchService;
  const mockHttp = {
    post: vi.fn(),
  };
  const mockPrisma = { $queryRaw: vi.fn() };

  beforeEach(async () => {
    mockHttp.post
      .mockReset()
      .mockReturnValue(of({ data: { vector: Array.from({ length: 384 }, () => 0.1) } }));
    mockPrisma.$queryRaw.mockReset().mockResolvedValue([]);
    const mod: TestingModule = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: SessionsService,
          useValue: { assertOwner: vi.fn(), findOne: vi.fn() },
        },
        { provide: HttpService, useValue: mockHttp },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) =>
              key === 'INTERNAL_API_KEY' ? 'test-key' : 'http://ai:8000',
            ),
          },
        },
      ],
    }).compile();
    service = mod.get(SearchService);
  });

  it('embeds the query via the AI service then queries pgvector with cosine', async () => {
    await service.run({ userId: 'user-1', sessionId: 'sess-1', q: 'youtube music' });
    expect(mockHttp.post).toHaveBeenCalledWith(
      'http://ai:8000/embed',
      { text: 'youtube music' },
      { headers: { 'x-internal-key': 'test-key' } },
    );
    expect(mockPrisma.$queryRaw).toHaveBeenCalled();
  });

  it('AI service error (network) → does NOT reject, goes straight to the keyword fallback', async () => {
    const kwRow = { id: 't9', title: 'YouTube nè', url: 'https://youtube.com' };
    mockHttp.post.mockReset();
    mockHttp.post.mockReturnValueOnce(throwError(() => new Error('ECONNREFUSED')));
    mockPrisma.$queryRaw.mockReset();
    mockPrisma.$queryRaw.mockResolvedValue([kwRow]);

    const res = await service.run({ userId: 'user-1', sessionId: 'sess-1', q: 'youtube' });

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(res).toEqual([kwRow]);
  });

  it('vector returns 0 results → keyword fallback with ILIKE on title/url', async () => {
    const kwRow = { id: 't9', title: 'YouTube nè', url: 'https://youtube.com' };
    mockPrisma.$queryRaw.mockReset();
    mockPrisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([kwRow]);

    const res = await service.run({ userId: 'user-1', sessionId: 'sess-1', q: 'youtube' });

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
    const [, fallbackArgs] = mockPrisma.$queryRaw.mock.calls;
    const query = String.raw(fallbackArgs[0] as unknown as TemplateStringsArray);
    expect(query).toMatch(/ILIKE/i);
    expect(fallbackArgs).toContain('%youtube%');
    expect(res).toEqual([kwRow]);
  });

  it('vector query uses a MATERIALIZED CTE — filters the session first, ORDER BY distance outside (avoids HNSW approximate dropping rows)', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ id: 't1', distance: 0.1 }]);

    await service.run({ userId: 'user-1', sessionId: 'sess-1', q: 'youtube' });

    const [args] = mockPrisma.$queryRaw.mock.calls[0];
    const query = String.raw(args as unknown as TemplateStringsArray);
    expect(query).toMatch(/AS MATERIALIZED/);
    const ctePos = query.indexOf('AS MATERIALIZED');
    const orderPos = query.indexOf('ORDER BY', ctePos);
    expect(orderPos).toBeGreaterThan(-1);
    expect(query.slice(ctePos, orderPos)).toMatch(/sessionId/);
  });

  it('vector has results → does NOT run the keyword fallback', async () => {
    const vecRow = { id: 't1', title: 'A', url: 'https://a.com', distance: 0.1 };
    mockPrisma.$queryRaw.mockReset();
    mockPrisma.$queryRaw.mockResolvedValueOnce([vecRow]);

    const res = await service.run({ userId: 'user-1', sessionId: 'sess-1', q: 'youtube' });

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(res).toEqual([vecRow]);
  });

  it('escapes ILIKE wildcards in keyword fallback queries', async () => {
    mockPrisma.$queryRaw.mockReset();
    mockPrisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await service.run({ userId: 'user-1', sessionId: 'sess-1', q: '100%_a\\b' });

    const [, fallbackArgs] = mockPrisma.$queryRaw.mock.calls;
    expect(fallbackArgs).toContain('%100\\%\\_a\\\\b%');
  });

  it('skips AI HTTP call immediately when AI_ENABLED=false', async () => {
    const disabledMod: TestingModule = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: SessionsService,
          useValue: { assertOwner: vi.fn(), findOne: vi.fn() },
        },
        { provide: HttpService, useValue: mockHttp },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) => {
              if (key === 'AI_ENABLED') return 'false';
              if (key === 'AI_SERVICE_URL') return 'http://ai:8000';
              return 'test-key';
            }),
          },
        },
      ],
    }).compile();
    const disabledSearch = disabledMod.get(SearchService);
    const kwRow = { id: 't2', title: 'Docs', url: 'https://docs.example.com' };
    mockHttp.post.mockReset();
    mockPrisma.$queryRaw.mockReset().mockResolvedValueOnce([kwRow]);

    const res = await disabledSearch.run({ userId: 'user-1', q: 'docs' });

    expect(mockHttp.post).not.toHaveBeenCalled();
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(res).toEqual([kwRow]);
  });
});