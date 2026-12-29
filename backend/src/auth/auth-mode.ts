import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';

export const LOCAL_DEFAULT_EMAIL = 'local@tabulk.local';

let processFallbackSecret: string | null = null;

export function isAuthDisabled(config?: ConfigService): boolean {
  const raw = config ? config.get<string>('AUTH_DISABLED') : process.env.AUTH_DISABLED;
  return raw === 'true';
}

export function assertSafeAuthMode(config?: ConfigService): void {
  if (!isAuthDisabled(config)) return;
  const nodeEnv = config ? config.get<string>('NODE_ENV') : process.env.NODE_ENV;
  const allowInsecure = config
    ? config.get<string>('ALLOW_INSECURE_NO_AUTH')
    : process.env.ALLOW_INSECURE_NO_AUTH;
  if (nodeEnv === 'production' && allowInsecure !== 'true') {
    throw new Error(
      'Refusing to start with AUTH_DISABLED=true in production. Set ALLOW_INSECURE_NO_AUTH=true only on a private single-user host.',
    );
  }
}

export function resolveJwtSecret(config: ConfigService): string {
  const configured = config.get<string>('JWT_SECRET')?.trim();
  if (configured) return configured;
  if (isAuthDisabled(config)) {
    if (!processFallbackSecret) {
      processFallbackSecret = randomBytes(32).toString('hex');
    }
    return processFallbackSecret;
  }
  return config.get<string>('JWT_SECRET')!;
}
