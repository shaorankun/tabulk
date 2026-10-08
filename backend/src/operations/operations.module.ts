import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: 'embed-jobs' })],
  controllers: [OperationsController],
  providers: [OperationsService],
  exports: [OperationsService],
})
export class OperationsModule {}