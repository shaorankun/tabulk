import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

@Injectable()
export class InternalKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    // Chỉ AI service có key mới gọi được /internal/* — trả false => Nest trả 403
    return req.headers['x-internal-key'] === this.config.get<string>('INTERNAL_API_KEY');
  }
}