import { Module } from '@nestjs/common';
import { BackfillService } from './backfill.service.js';

@Module({
  providers: [BackfillService],
  exports: [BackfillService],
})
export class BackfillModule {}