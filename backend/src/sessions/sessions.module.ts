import { Module } from '@nestjs/common';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  controllers: [SessionsController],
  providers: [SessionsService],
  exports: [SessionsService], // exported so GroupsModule and SyncModule can do the ownership check
})
export class SessionsModule {}
