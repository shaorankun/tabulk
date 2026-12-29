import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

export interface SearchRow {
  id: string;
  title: string;
  url: string;
  sessionId: string;
  sessionName: string;
  distance?: number;
}

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async run(params: {
    userId: string;
    sessionId?: string;
    q: string;
    since?: string;
    until?: string;
  }) {
    const { userId, sessionId, q, since, until } = params;
    if (sessionId) await this.sessions.assertOwner(sessionId, userId); // 403 on another owner, 404 on unknown

    const sinceDate = since ? new Date(since) : null;
    const untilDate = until ? new Date(until) : null;
    if (sinceDate && untilDate && sinceDate > untilDate) {
      throw new BadRequestException('since must not be later than until');
    }

    const scope = sessionId
      ? Prisma.sql`g."sessionId" = ${sessionId}`
      : Prisma.sql`s."userId" = ${userId}`;
    const sinceClause = sinceDate ? Prisma.sql`AND t."lastAccessedAt" >= ${sinceDate}` : Prisma.empty;
    const untilClause = untilDate ? Prisma.sql`AND t."lastAccessedAt" <= ${untilDate}` : Prisma.empty;

    let vectorHits: SearchRow[] = [];
    const aiEnabled = this.config.get<string>('AI_ENABLED') !== 'false';
    const aiUrl = this.config.get<string>('AI_SERVICE_URL')?.trim();
    if (aiEnabled && aiUrl) {
      try {
        const internalKey = this.config.get<string>('INTERNAL_API_KEY') ?? '';
        const { data } = await firstValueFrom(
          this.http.post<{ vector: number[] }>(
            `${aiUrl}/embed`,
            { text: q },
            { headers: { 'x-internal-key': internalKey } },
          ),
        );
        const vectorStr = `[${data.vector.join(',')}]`;

        vectorHits = await this.prisma.$queryRaw<SearchRow[]>`
          WITH "session_tabs" AS MATERIALIZED (
            SELECT t.id, t.title, t.url, t.embedding, s.name AS "sessionName", g."sessionId"
            FROM "Tab" t
            JOIN "Group" g ON t."groupId" = g.id
            JOIN "Session" s ON g."sessionId" = s.id
            WHERE ${scope}
              AND t.embedding IS NOT NULL
              ${sinceClause}
              ${untilClause}
          )
          SELECT id, title, url, "sessionName", "sessionId",
                 (embedding <=> ${vectorStr}::vector) AS distance
          FROM "session_tabs"
          ORDER BY distance ASC
          LIMIT 10
        `;
      } catch {
        // embed failed (network) or the vector query failed → skip it, fall back to keyword
      }
    }

    if (vectorHits.length > 0) return vectorHits;

    const escaped = q.toLowerCase().replace(/[\\%_]/g, '\\$&');
    const pattern = `%${escaped}%`;
    return this.prisma.$queryRaw<SearchRow[]>`
      SELECT t.id, t.title, t.url, s.name AS "sessionName", g."sessionId"
      FROM "Tab" t
      JOIN "Group" g ON t."groupId" = g.id
      JOIN "Session" s ON g."sessionId" = s.id
      WHERE ${scope}
        AND (LOWER(t.title) ILIKE ${pattern} OR LOWER(t.url) ILIKE ${pattern})
        ${sinceClause}
        ${untilClause}
        -- the fallback answers "what was I reading": most recent first,
        -- never-accessed rows last (they only carry createdAt as a proxy)
        ORDER BY t."lastAccessedAt" DESC NULLS LAST
        LIMIT 10
    `;
  }
}