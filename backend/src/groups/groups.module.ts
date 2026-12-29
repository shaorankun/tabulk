import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { SessionsModule } from '../sessions/sessions.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';

@Module({
  imports: [SessionsModule, HttpModule.register({ timeout: 10000 }), OperationsModule],
  controllers: [GroupsController],
  providers: [GroupsService],
  exports: [GroupsService], // TabsModule and SyncModule use it for the ownership check
})
export class GroupsModule {}