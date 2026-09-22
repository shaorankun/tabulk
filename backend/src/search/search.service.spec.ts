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
    post: vi.fn().mockReturnValue(of({ data: { vector: Array.from({ length: 384 }, () => 0.1) } })),
  };
  const mockPrisma = { $queryRaw: vi.fn().mockResolvedValue([]) };

  beforeEach(async () => {
    const mod: TestingModule = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SessionsService, useValue: { findOne: vi.fn() } },
        { provide: HttpService, useValue: mockHttp },
        { provide: ConfigService, useValue: { get: vi.fn().mockReturnValue('http://ai:8000') } },
      ],
    }).compile();
    service = mod.get(SearchService);
  });

  it('embed query qua AI service rồi query pgvector cosine', async () => {
    await service.search('sess-1', 'user-1', 'youtube music');
    expect(mockHttp.post).toHaveBeenCalledWith('http://ai:8000/embed', {
      text: 'youtube music',
    });
    expect(mockPrisma.$queryRaw).toHaveBeenCalled();
  });

  it('AI service lỗi (network) → reject để caller nhận lỗi', async () => {
    mockHttp.post.mockReturnValueOnce(throwError(() => new Error('ECONNREFUSED')));
    await expect(service.search('sess-1', 'user-1', 'x')).rejects.toThrow('ECONNREFUSED');
  });
});