import { Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async search(sessionId: string, userId: string, query: string) {
    await this.sessions.findOne(sessionId, userId); // 403 if not the owner

    let vectorHits: { id: string; title: string; url: string; distance: number }[] = [];
    try {
      const aiUrl = this.config.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000';
      const { data } = await firstValueFrom(
        this.http.post<{ vector: number[] }>(`${aiUrl}/embed`, { text: query }),
      );
      const vectorStr = `[${data.vector.join(',')}]`;

      vectorHits = await this.prisma.$queryRaw<{ id: string; title: string; url: string; distance: number }[]>`
        WITH "session_tabs" AS MATERIALIZED (
          SELECT t.id, t.title, t.url, t.embedding
          FROM "Tab" t
          JOIN "Group" g ON t."groupId" = g.id
          WHERE g."sessionId" = ${sessionId}
            AND t.embedding IS NOT NULL
        )
        SELECT id, title, url,
               (embedding <=> ${vectorStr}::vector) AS distance
        FROM "session_tabs"
        ORDER BY distance ASC
        LIMIT 10
      `;
    } catch {
      // embed failed with a network error or the vector query failed → skip it, fall back to keyword
    }

    if (vectorHits.length > 0) return vectorHits;

    const pattern = `%${query.toLowerCase()}%`;
    return this.prisma.$queryRaw<{ id: string; title: string; url: string }[]>`
      SELECT t.id, t.title, t.url
      FROM "Tab" t
      JOIN "Group" g ON t."groupId" = g.id
      WHERE g."sessionId" = ${sessionId}
        AND (LOWER(t.title) ILIKE ${pattern} OR LOWER(t.url) ILIKE ${pattern})
      ORDER BY t."createdAt" ASC
      LIMIT 10
    `;
  }
}