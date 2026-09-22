import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SessionsService } from '../sessions/sessions.service.js';

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
  ) {}

  async create(sessionId: string, userId: string, name: string) {
    await this.sessions.findOne(sessionId, userId); // throws 403/404 nếu không owner
    return this.prisma.group.create({ data: { name, sessionId } });
  }

  async update(id: string, userId: string, name: string) {
    const group = await this.prisma.group.findUnique({
      where: { id },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();
    return this.prisma.group.update({ where: { id }, data: { name } });
  }

  async remove(id: string, userId: string) {
    const group = await this.prisma.group.findUnique({
      where: { id },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();
    await this.prisma.group.delete({ where: { id } });
  }
}