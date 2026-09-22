import { Module } from '@nestjs/common';
import { AiClientController } from './ai-client.controller.js';
import { AiClientService } from './ai-client.service.js';
import { InternalKeyGuard } from './guards/internal-key.guard.js';

@Module({
  controllers: [AiClientController],
  providers: [AiClientService, InternalKeyGuard],
})
export class AiClientModule {}