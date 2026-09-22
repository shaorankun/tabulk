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
    await this.sessions.findOne(sessionId, userId); // 403 nếu không owner

    const aiUrl = this.config.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000';
    const { data } = await firstValueFrom(
      this.http.post<{ vector: number[] }>(`${aiUrl}/embed`, { text: query }),
    );
    const vectorStr = `[${data.vector.join(',')}]`;

    return this.prisma.$queryRaw<{ id: string; title: string; url: string; distance: number }[]>`
      SELECT t.id, t.title, t.url,
             (t.embedding <=> ${vectorStr}::vector) AS distance
      FROM "Tab" t
      JOIN "Group" g ON t."groupId" = g.id
      WHERE g."sessionId" = ${sessionId}
        AND t.embedding IS NOT NULL
      ORDER BY distance ASC
      LIMIT 10
    `;
  }
}