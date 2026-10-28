import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SavingsService } from './savings.service.js';
import { CreateSavingsDto } from './dto/create-savings.dto.js';
import { SummaryQueryDto } from './dto/summary-query.dto.js';

@ApiTags('savings')
@ApiBearerAuth()
@Controller('savings')
export class SavingsController {
  constructor(private readonly savings: SavingsService) {}

  @Post('events')
  @ApiOperation({ summary: 'Append a batch of estimated savings events' })
  create(@CurrentUser() user: { id: string }, @Body() body: CreateSavingsDto) {
    return this.savings.create(user.id, body);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Aggregate the estimated savings for the dashboard' })
  summary(@CurrentUser() user: { id: string }, @Query() query: SummaryQueryDto) {
    return this.savings.summary(user.id, query.days ?? 30, query.tzOffsetMinutes ?? 0);
  }
}
