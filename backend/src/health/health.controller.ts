import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '../auth/decorators/public.decorator.js';
import { isAuthDisabled } from '../auth/auth-mode.js';
import { isAiEnabled } from '../embed-queue/embed-queue.module.js';

@Controller('health')
export class HealthController {
  constructor(private readonly config: ConfigService) {}

  @Public()
  @Get()
  check() {
    const aiUrl = this.config.get<string>('AI_SERVICE_URL')?.trim();
    return {
      ok: true,
      authRequired: !isAuthDisabled(this.config),
      aiEnabled: isAiEnabled(this.config) && Boolean(aiUrl),
    };
  }
}
