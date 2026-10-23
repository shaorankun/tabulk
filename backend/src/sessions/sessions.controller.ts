import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SessionsService } from './sessions.service.js';
import { CreateSessionDto } from './dto/session.dto.js';

@ApiTags('sessions')
@ApiBearerAuth()
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  @ApiOperation({ summary: 'List all sessions of the logged-in user' })
  findAll(@CurrentUser() user: { id: string }) {
    return this.sessions.findAll(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new session' })
  create(@CurrentUser() user: { id: string }, @Body() dto: CreateSessionDto) {
    return this.sessions.create(user.id, dto.name);
  }

  @Post('import')
  @ApiOperation({ summary: 'Create a session from an exported document' })
  importOne(@CurrentUser() user: { id: string }, @Body() body: unknown) {
    return this.sessions.importOne(user.id, body);
  }

  @Get(':id/export')
  @ApiOperation({ summary: 'Export one session as a JSON document' })
  exportOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.sessions.exportOne(id, user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a session by ID (with groups + tabs)' })
  findOne(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.sessions.findOne(id, user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a session' })
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.sessions.remove(id, user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a session' })
  update(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: CreateSessionDto,
  ) {
    return this.sessions.update(id, user.id, dto.name);
  }
}
