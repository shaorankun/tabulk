import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { EXPORT_FORMAT, EXPORT_VERSION, SessionExportDoc } from './session-export.js';
import {
  OperationsService,
  SessionDeletePayload,
} from '../operations/operations.service.js';

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly operations: OperationsService,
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
    await this.findOne(id, userId); // ownership check, throws 403/404 if it does not match
    return this.prisma.session.update({ where: { id }, data: { name } });
  }
}
