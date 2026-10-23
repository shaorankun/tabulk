import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { OperationsModule } from '../operations/operations.module.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: 'embed-jobs' }), OperationsModule],
  controllers: [SessionsController],
  providers: [SessionsService],
  exports: [SessionsService], // exported so GroupsModule and SyncModule can do the ownership check
})
export class SessionsModule {}
