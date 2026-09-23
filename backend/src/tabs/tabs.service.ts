import { Injectable, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class TabsService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('embed-jobs') private readonly embedQueue: Queue,
  ) {}

  async create(groupId: string, userId: string, title: string, url: string) {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: { session: true },
    });
    if (!group) throw new NotFoundException('Group not found');
    if (group.session.userId !== userId) throw new ForbiddenException();

    const tab = await this.prisma.tab.create({ data: { title, url, groupId } });
    await this.embedQueue.add('embed', { tabId: tab.id, title, url }); // fire and forget
    return tab;
  }

  async remove(id: string, userId: string) {
    const tab = await this.prisma.tab.findUnique({
      where: { id },
      include: { group: { include: { session: true } } },
    });
    if (!tab) throw new NotFoundException('Tab not found');
    if (tab.group.session.userId !== userId) throw new ForbiddenException();
    await this.prisma.tab.delete({ where: { id } });
  }

  async move(id: string, userId: string, targetGroupId: string) {
    const tab = await this.prisma.tab.findUnique({
      where: { id },
      include: { group: { include: { session: true } } },
    });
    if (!tab) throw new NotFoundException('Tab not found');
    if (tab.group.session.userId !== userId) throw new ForbiddenException();

    const target = await this.prisma.group.findUnique({
      where: { id: targetGroupId },
      include: { session: true },
    });
    if (!target) throw new NotFoundException('Group not found');
    if (target.session.userId !== userId) throw new ForbiddenException();
    if (target.sessionId !== tab.group.sessionId) {
      throw new ConflictException('Cannot move tab across sessions');
    }

    return this.prisma.tab.update({ where: { id }, data: { groupId: targetGroupId } });
  }
}