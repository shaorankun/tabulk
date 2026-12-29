import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsNumber } from 'class-validator';
import { Public } from '../auth/decorators/public.decorator.js';
import { InternalKeyGuard } from './guards/internal-key.guard.js';
import { AiClientService } from './ai-client.service.js';

export class VectorDto {
  @IsArray()
  @ArrayMinSize(384)
  @ArrayMaxSize(384)
  @IsNumber({}, { each: true })
  vector: number[];
}

@ApiTags('internal')
@Public() // bypass the global JWT guard
@UseGuards(InternalKeyGuard) // but x-internal-key is still required
@Controller('internal')
export class AiClientController {
  constructor(private readonly svc: AiClientService) {}

  @Post('vectors/:tabId')
  @HttpCode(HttpStatus.OK)
  save(@Param('tabId') tabId: string, @Body() dto: VectorDto) {
    return this.svc.saveVector(tabId, dto.vector);
  }
}