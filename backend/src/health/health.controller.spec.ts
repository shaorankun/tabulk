import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller.js';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return { get: vi.fn((key: string) => values[key]) } as unknown as ConfigService;
}

describe('HealthController', () => {
  it('reports authRequired=true and aiEnabled=false when AI is disabled', () => {
    const controller = new HealthController(
      makeConfig({ AI_ENABLED: 'false', AI_SERVICE_URL: 'http://ai:8000', AUTH_DISABLED: 'false' }),
    );
    expect(controller.check()).toEqual({
      ok: true,
      authRequired: true,
      aiEnabled: false,
    });
  });

  it('reports aiEnabled=false when AI_SERVICE_URL is missing even if AI_ENABLED is unset', () => {
    const controller = new HealthController(makeConfig({}));
    expect(controller.check()).toEqual({
      ok: true,
      authRequired: true,
      aiEnabled: false,
    });
  });

  it('reports authRequired=false and aiEnabled=true when configured for local no-auth with AI', () => {
    const controller = new HealthController(
      makeConfig({ AUTH_DISABLED: 'true', AI_SERVICE_URL: 'http://localhost:8000' }),
    );
    expect(controller.check()).toEqual({
      ok: true,
      authRequired: false,
      aiEnabled: true,
    });
  });
});
