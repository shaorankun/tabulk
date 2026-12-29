import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateSavingsDto } from './dto/create-savings.dto.js';

const RETENTION_DAYS = 365;
const MAX_FUTURE_MS = 60 * 60 * 1000;
const DAY_MS = 86_400_000;

interface DailyRow {
  date: string;
  savedMb: number;
  closedMb: number;
  suspendedMb: number;
  closed: number;
  suspended: number;
  reversed: number;
}

const localDay = (at: Date, tzOffsetMinutes: number) =>
  new Date(at.getTime() + tzOffsetMinutes * 60_000).toISOString().slice(0, 10);


@Injectable()
export class SavingsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateSavingsDto) {
    const now = Date.now();
    const events = [...dto.events].sort(
      (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt),
    );
    for (const e of events) {
      if (Date.parse(e.occurredAt) > now + MAX_FUTURE_MS) {
        throw new BadRequestException('occurredAt is in the future');
      }
    }
    let accepted = 0;
    let duplicates = 0;
    let reversed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const e of events) {
        // Use INSERT ... ON CONFLICT DO NOTHING so duplicate UUIDs never raise
        // 23505/P2002 and abort the PostgreSQL transaction (25P02).
        const { count } = await tx.savingsEvent.createMany({
          data: [
            {
              id: e.id,
              userId,
              kind: e.kind,
              url: e.url,
              domain: e.domain,
              mb: e.mb,
              occurredAt: new Date(e.occurredAt),
            },
          ],
          skipDuplicates: true,
        });
        if (count === 0) {
          duplicates += 1;
          continue;
        }
        accepted += 1;
        if (e.kind !== 'reopen') continue;
        const target = await tx.savingsEvent.findFirst({
          where: {
            userId,
            url: e.url,
            reversed: false,
            kind: { in: ['close', 'suspend'] },
            occurredAt: { lte: new Date(e.occurredAt) },
          },
          orderBy: { occurredAt: 'desc' },
        });
        if (target) {
          await tx.savingsEvent.update({
            where: { userId_id: { userId, id: target.id } },
            data: { reversed: true },
          });
          reversed += 1;
        }
      }
    });
    void this.prune(now);
    return { accepted, duplicates, reversed };
  }

  async summary(userId: string, days: number, tzOffsetMinutes: number) {
    const now = Date.now();
    const events = await this.prisma.savingsEvent.findMany({
      where: { userId },
      select: { kind: true, domain: true, mb: true, occurredAt: true, reversed: true },
    });
    const saved = events.filter(
      (e) => (e.kind === 'close' || e.kind === 'suspend') && !e.reversed,
    );

    const todayKey = localDay(new Date(now), tzOffsetMinutes);
    const keys: string[] = [];
    for (let d = days - 1; d >= 0; d -= 1) {
      keys.push(localDay(new Date(now - d * DAY_MS), tzOffsetMinutes));
    }
    const buckets = new Map<string, DailyRow>(
      keys.map((date) => [
        date,
        { date, savedMb: 0, closedMb: 0, suspendedMb: 0, closed: 0, suspended: 0, reversed: 0 },
      ]),
    );
    for (const e of saved) {
      const bucket = buckets.get(localDay(e.occurredAt, tzOffsetMinutes));
      if (!bucket) continue;
      if (e.kind === 'close') {
        bucket.closedMb += e.mb;
        bucket.closed += 1;
      } else {
        bucket.suspendedMb += e.mb;
        bucket.suspended += 1;
      }
      bucket.savedMb += e.mb;
    }
    for (const e of events) {
      if (e.kind !== 'reopen') continue;
      const bucket = buckets.get(localDay(e.occurredAt, tzOffsetMinutes));
      if (bucket) bucket.reversed += 1;
    }

    const sevenKey = localDay(new Date(now - 6 * DAY_MS), tzOffsetMinutes);
    const round = (n: number) => Math.round(n * 10) / 10;
    const domains = new Map<string, { savedMb: number; tabs: number }>();
    for (const e of saved) {
      const d = domains.get(e.domain) ?? { savedMb: 0, tabs: 0 };
      d.savedMb += e.mb;
      d.tabs += 1;
      domains.set(e.domain, d);
    }
    const oldest = events.reduce<number | null>(
      (min, e) => (min === null || e.occurredAt.getTime() < min ? e.occurredAt.getTime() : min),
      null,
    );

    return {
      totalMb: round(saved.reduce((n, e) => n + e.mb, 0)),
      todayMb: round(
        saved
          .filter((e) => localDay(e.occurredAt, tzOffsetMinutes) === todayKey)
          .reduce((n, e) => n + e.mb, 0),
      ),
      last7Mb: round(
        saved
          .filter((e) => localDay(e.occurredAt, tzOffsetMinutes) >= sevenKey)
          .reduce((n, e) => n + e.mb, 0),
      ),
      firstEventAt: oldest === null ? null : new Date(oldest).toISOString(),
      daily: keys.map((date) => {
        const b = buckets.get(date)!;
        return {
          ...b,
          savedMb: round(b.savedMb),
          closedMb: round(b.closedMb),
          suspendedMb: round(b.suspendedMb),
        };
      }),
      topDomains: [...domains.entries()]
        .map(([domain, d]) => ({ domain, savedMb: round(d.savedMb), tabs: d.tabs }))
        .sort((a, b) => b.savedMb - a.savedMb || a.domain.localeCompare(b.domain))
        .slice(0, 5),
    };
  }

  private async prune(now: number) {
    try {
      await this.prisma.savingsEvent.deleteMany({
        where: { occurredAt: { lt: new Date(now - RETENTION_DAYS * DAY_MS) } },
      });
    } catch {
      // pruning is opportunistic; a failure must not fail the write
    }
  }
}

