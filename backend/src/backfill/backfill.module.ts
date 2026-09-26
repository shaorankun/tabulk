import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BackfillService } from './backfill.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: 'embed-jobs' })],
  providers: [BackfillService],
  exports: [BackfillService],
})
export class BackfillModule {}