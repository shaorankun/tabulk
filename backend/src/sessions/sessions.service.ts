import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class SessionsService {
  constructor(private readonly prisma: PrismaService) {}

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
      include: { groups: { include: { tabs: true } } },
    });
    if (!session) throw new NotFoundException('Session not found');
    if (session.userId !== userId) throw new ForbiddenException();
    return session;
  }

  async remove(id: string, userId: string) {
    await this.findOne(id, userId); // ownership check, throws 403/404 if it does not match
    await this.prisma.session.delete({ where: { id } });
  }

  async update(id: string, userId: string, name: string) {
    await this.findOne(id, userId); // ownership check, throws 403/404 if it does not match
    return this.prisma.session.update({ where: { id }, data: { name } });
  }
}
