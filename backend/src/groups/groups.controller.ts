import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { GroupsService } from './groups.service.js';
import { GroupNameDto, GroupOrderDto } from './dto/group.dto.js';

@ApiTags('groups')
@ApiBearerAuth()
@Controller()
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Post('sessions/:sessionId/groups')
  @ApiOperation({ summary: 'Create a new group in the session' })
  create(
    @Param('sessionId') sessionId: string,
    @CurrentUser() user: { id: string },
    @Body() dto: GroupNameDto,
  ) {
    return this.groups.create(sessionId, user.id, dto.name);
  }

  @Put('groups/:id')
  @ApiOperation({ summary: 'Rename a group' })
  update(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: GroupNameDto,
  ) {
    return this.groups.update(id, user.id, dto.name);
  }

  @Delete('groups/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a group' })
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.groups.remove(id, user.id);
  }

  @Patch('groups/:id/order')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Reorder the tabs of a group' })
  reorder(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: GroupOrderDto,
  ) {
    return this.groups.reorder(id, user.id, dto.tabIds);
  }

  @Post('groups/:id/split')
  @ApiOperation({ summary: 'Let the AI split a group into 2 groups by topic' })
  split(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.groups.split(id, user.id);
  }
}