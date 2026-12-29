import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  ExportTooLargeError,
  InvalidExportError,
  SessionExportDoc,
  parseSessionExport,
} from './session-export.js';
import {
  OperationsService,
  SessionDeletePayload,
} from '../operations/operations.service.js';

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly operations: OperationsService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  async findAll(userId: string) {
    const rows = await this.prisma.session.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        _count: { select: { groups: true } },
        groups: { select: { _count: { select: { tabs: true } } } },
      },
    });
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      userId: s.userId,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      groupCount: s._count.groups,
      tabCount: s.groups.reduce((n, g) => n + g._count.tabs, 0),
    }));
  }

  create(userId: string, name: string) {
    return this.prisma.session.create({ data: { name, userId } });
  }

  async assertOwner(id: string, userId: string): Promise<void> {
    const session = await this.prisma.session.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== userId) throw new ForbiddenException();
  }

  async findOne(id: string, userId: string) {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: {
        groups: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            tabs: {
              orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            },
          },
        },
      },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== userId) throw new ForbiddenException();
    return session;
  }

  async exportOne(id: string, userId: string): Promise<SessionExportDoc> {
    const session = await this.prisma.session.findUnique({
      where: { id },
      include: {
        groups: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            tabs: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
          },
        },
      },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== userId) throw new ForbiddenException();
    return {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      session: { name: session.name },
      groups: session.groups.map((g) => ({
        name: g.name,
        tabs: g.tabs.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favIconUrl })),
      })),
    };
  }

  async importOne(userId: string, input: unknown) {
    let doc: SessionExportDoc;
    try {
      doc = parseSessionExport(input);
    } catch (e) {
      if (e instanceof ExportTooLargeError) throw new BadRequestException('export-too-large');
      const path = e instanceof InvalidExportError ? e.path : 'document';
      throw new BadRequestException(`invalid-export: ${path}`);
    }

    const TAB_INSERT_CHUNK = 2_000;
    const created = await this.prisma.$transaction(
      async (tx) => {
        const name = await this.uniqueName(tx, userId, doc.session.name);
        const base = Date.now();
        const session = await tx.session.create({
          data: { name, userId, createdAt: new Date(base) },
        });
        const groupRows = doc.groups.map((group, gi) => ({
          id: randomUUID(),
          name: group.name,
          sessionId: session.id,
          createdAt: new Date(base + gi),
        }));
        if (groupRows.length) {
          await tx.group.createMany({ data: groupRows });
        }
        const tabRows: Prisma.TabCreateManyInput[] = [];
        const jobs: { name: string; data: { tabId: string; title: string; url: string } }[] = [];
        const lastAccessedAt = new Date(base);
        for (const [gi, group] of doc.groups.entries()) {
          const groupId = groupRows[gi].id;
          for (const [ti, tab] of group.tabs.entries()) {
            const id = randomUUID();
            tabRows.push({
              id,
              title: tab.title,
              url: tab.url,
              favIconUrl: tab.favIconUrl,
              groupId,
              position: ti,
              lastAccessedAt,
              accessCount: 0,
            });
            jobs.push({
              name: 'embed',
              data: { tabId: id, title: tab.title, url: tab.url },
            });
          }
        }
        for (let i = 0; i < tabRows.length; i += TAB_INSERT_CHUNK) {
          await tx.tab.createMany({ data: tabRows.slice(i, i + TAB_INSERT_CHUNK) });
        }
        return { session, jobs, tabCount: tabRows.length, groupCount: doc.groups.length };
      },
      { timeout: 30_000 },
    );

    if (created.jobs.length) {
      try {
        await this.embedQueue.addBulk(created.jobs);
      } catch (e) {
        this.logger.warn(
          `Failed to enqueue ${created.jobs.length} embed job(s) for imported session ${created.session.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    return {
      id: created.session.id,
      name: created.session.name,
      groupCount: created.groupCount,
      tabCount: created.tabCount,
    };
  }

  /** `Work`, then `Work (2)`, `Work (3)` - the suffix a user would type (IE3). */
  private async uniqueName(
    tx: Prisma.TransactionClient,
    userId: string,
    base: string,
  ): Promise<string> {
    const rows = await tx.session.findMany({
      where: { userId, name: { startsWith: base } },
      select: { name: true },
    });
    const taken = new Set(rows.map((r) => r.name));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base} (${n})`)) n += 1;
    return `${base} (${n})`;
  }

  async remove(id: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({
        where: { id },
        include: {
          groups: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            include: {
              tabs: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] },
            },
          },
        },
      });
      if (!session) throw new NotFoundException('Session not found');
      if (session.userId !== userId) throw new ForbiddenException();

      await tx.session.delete({ where: { id } });
      await this.operations.log(tx, {
        userId,
        kind: 'session-delete',
        payload: {
          sessionId: session.id,
          sessionName: session.name,
          sessionCreatedAt: session.createdAt.toISOString(),
          groups: session.groups.map((g) => ({
            id: g.id,
            name: g.name,
            createdAt: g.createdAt.toISOString(),
            tabs: g.tabs.map((t) => ({
              id: t.id,
              title: t.title,
              url: t.url,
              favIconUrl: t.favIconUrl,
              lastAccessedAt: t.lastAccessedAt ? t.lastAccessedAt.toISOString() : null,
              accessCount: t.accessCount,
              position: t.position,
              createdAt: t.createdAt.toISOString(),
            })),
          })),
        } satisfies SessionDeletePayload,
      });
    });
  }

  async update(id: string, userId: string, name: string) {
    await this.assertOwner(id, userId); // ownership check, throws 403/404 if it does not match
    return this.prisma.session.update({ where: { id }, data: { name } });
  }
}
