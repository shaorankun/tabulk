import { timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

@Injectable()
export class InternalKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('INTERNAL_API_KEY');
    if (!expected) return false;

    const req = context.switchToHttp().getRequest<Request>();
    const provided = req.headers['x-internal-key'];
    if (typeof provided !== 'string' || !provided) return false;

    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;

    // Only the AI service holds the key and can call /internal/* — returning false => Nest replies 403
    return timingSafeEqual(providedBuf, expectedBuf);
  }
}
