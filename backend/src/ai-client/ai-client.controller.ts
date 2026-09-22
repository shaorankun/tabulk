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
import { IsArray, IsNumber } from 'class-validator';
import { Public } from '../auth/decorators/public.decorator.js';
import { InternalKeyGuard } from './guards/internal-key.guard.js';
import { AiClientService } from './ai-client.service.js';

class VectorDto {
  @IsArray()
  @IsNumber({}, { each: true })
  vector: number[];
}

@ApiTags('internal')
@Public() // bỏ qua global JWT guard
@UseGuards(InternalKeyGuard) // nhưng phải có x-internal-key
@Controller('internal')
export class AiClientController {
  constructor(private readonly svc: AiClientService) {}

  @Post('vectors/:tabId')
  @HttpCode(HttpStatus.OK)
  save(@Param('tabId') tabId: string, @Body() dto: VectorDto) {
    return this.svc.saveVector(tabId, dto.vector);
  }
}