import { Controller, Get, Post, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { OperationsService } from './operations.service.js';
import { ListOperationsDto } from './dto/list-operations.dto.js';

@ApiTags('operations')
@ApiBearerAuth()
@Controller('operations')
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Get()
  @ApiOperation({ summary: 'List recent operations for the current user' })
  list(@CurrentUser() user: { id: string }, @Query() query: ListOperationsDto) {
    return this.operations.findAll(user.id, query.limit);
  }

  @Post(':id/undo')
  @ApiOperation({ summary: 'Undo a destructive operation' })
  undo(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.operations.undo(id, user.id);
  }
}