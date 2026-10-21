import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { TabsService } from './tabs.service.js';
import { CreateTabDto, MoveTabDto } from './dto/tab.dto.js';

@ApiTags('tabs')
@ApiBearerAuth()
@Controller()
export class TabsController {
  constructor(private readonly tabs: TabsService) {}

  @Post('groups/:groupId/tabs')
  @ApiOperation({ summary: 'Create a tab in the group and push an embed job' })
  create(
    @Param('groupId') groupId: string,
    @CurrentUser() user: { id: string },
    @Body() dto: CreateTabDto,
  ) {
    return this.tabs.create(groupId, user.id, dto.title, dto.url);
  }

  @Patch('tabs/:id')
  @ApiOperation({ summary: 'Move a tab, optionally to a position inside the target group' })
  move(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: MoveTabDto,
  ) {
    return this.tabs.move(id, user.id, dto.groupId, dto.position);
  }

  @Delete('tabs/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a tab' })
  remove(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Query('source') source?: string,
  ) {
    return this.tabs.remove(id, user.id, source);
  }
}