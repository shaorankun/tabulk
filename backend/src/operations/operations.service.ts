import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateOperationDto } from './dto/create-operation.dto.js';

@Injectable()
export class OperationsService {
  constructor(private readonly prisma: PrismaService) {}

  async log(tx: Prisma.TransactionClient, data: CreateOperationDto) {
    return tx.operationLog.create({
      data: {
        userId: data.userId,
        kind: data.kind,
        payload: data.payload,
      },
    });
  }

  async findAll(userId: string, limit = 20) {
    // Opportunistic retention (P5-D9): no scheduler, the history poll IS the
    // tick. Fire-and-forget so a slow prune never blocks the listing, and a
    // prune error never fails a read.
    void this.pruneOldOperations().catch(() => {});
    const take = Math.min(Math.max(limit, 1), 100);
    return this.prisma.operationLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  async pruneOldOperations(retentionDays = 30) {
    const olderThan = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    return this.prisma.operationLog.deleteMany({
      where: { createdAt: { lt: olderThan } },
    });
  }
}