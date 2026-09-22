import { Module } from '@nestjs/common';
import { SessionsModule } from '../sessions/sessions.module.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';

@Module({
  imports: [SessionsModule],
  controllers: [GroupsController],
  providers: [GroupsService],
  exports: [GroupsService], // TabsModule, SyncModule dùng ownership check
})
export class GroupsModule {}