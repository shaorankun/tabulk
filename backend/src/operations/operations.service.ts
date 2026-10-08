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
}