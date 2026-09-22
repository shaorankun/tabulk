import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { SessionsModule } from '../sessions/sessions.module.js';
import { SyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [SessionsModule, BullModule.registerQueue({ name: 'embed-jobs' })],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}