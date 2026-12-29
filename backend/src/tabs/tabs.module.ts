import { Module } from '@nestjs/common';
import { TabsController } from './tabs.controller.js';
import { TabsService } from './tabs.service.js';
import { OperationsModule } from '../operations/operations.module.js';

@Module({
  imports: [OperationsModule],
  controllers: [TabsController],
  providers: [TabsService],
  exports: [TabsService],
})
export class TabsModule {}