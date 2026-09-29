import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AiClientService {
  constructor(private readonly prisma: PrismaService) {}

  async saveVector(tabId: string, vector: number[]) {
    const tab = await this.prisma.tab.findUnique({ where: { id: tabId } });
    if (!tab) throw new NotFoundException('Tab not found');

    // Unsupported("vector") cannot be used through the Prisma client → raw SQL
    const vectorStr = `[${vector.join(',')}]`;
    await this.prisma.$executeRaw`
      UPDATE "Tab" SET embedding = ${vectorStr}::vector WHERE id = ${tabId}
    `;
    return { ok: true };
  }
}