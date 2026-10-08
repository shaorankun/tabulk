import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { TabsController } from './tabs.controller.js';
import { TabsService } from './tabs.service.js';
import { OperationsModule } from '../operations/operations.module.js';

@Module({
  imports: [BullModule.registerQueue({ name: 'embed-jobs' }), OperationsModule],
  controllers: [TabsController],
  providers: [TabsService],
  exports: [TabsService],
})
export class TabsModule {}