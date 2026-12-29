import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import { InternalKeyGuard } from './internal-key.guard.js';

function makeContext(header: string | string[] | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: header === undefined ? {} : { 'x-internal-key': header },
      }),
    }),
  } as unknown as ExecutionContext;
}

function makeGuard(configuredKey: string | undefined): InternalKeyGuard {
  const config = {
    get: (key: string) => (key === 'INTERNAL_API_KEY' ? configuredKey : undefined),
  } as unknown as ConfigService;
  return new InternalKeyGuard(config);
}

describe('InternalKeyGuard', () => {
  it('allows a matching key', () => {
    const guard = makeGuard('super-secret-internal-key');
    expect(guard.canActivate(makeContext('super-secret-internal-key'))).toBe(true);
  });

  it('rejects a wrong key of the same length', () => {
    const guard = makeGuard('super-secret-internal-key');
    expect(guard.canActivate(makeContext('super-secret-internal-kez'))).toBe(false);
  });

  it('rejects a wrong key of a different length', () => {
    const guard = makeGuard('super-secret-internal-key');
    expect(guard.canActivate(makeContext('short'))).toBe(false);
  });

  it('rejects a missing header when a key is configured', () => {
    const guard = makeGuard('super-secret-internal-key');
    expect(guard.canActivate(makeContext(undefined))).toBe(false);
  });

  it('rejects a missing header when INTERNAL_API_KEY is unset', () => {
    const guard = makeGuard(undefined);
    expect(guard.canActivate(makeContext(undefined))).toBe(false);
  });

  it('rejects an empty header when INTERNAL_API_KEY is empty', () => {
    const guard = makeGuard('');
    expect(guard.canActivate(makeContext(''))).toBe(false);
  });

  it('rejects an array header value', () => {
    const guard = makeGuard('super-secret-internal-key');
    expect(guard.canActivate(makeContext(['super-secret-internal-key']))).toBe(false);
  });
});
