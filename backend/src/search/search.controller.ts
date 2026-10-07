import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SearchService } from './search.service.js';

class SearchQueryDto {
  @ApiProperty({ example: 'youtube music' })
  @IsString()
  @MinLength(1, { message: 'q không được rỗng' })
  q: string;

  @ApiPropertyOptional({ example: 'b10a2186-0182-4c8c-8d64-5c9c83d6b6a0' })
  @IsOptional()
  @IsString()
  sessionId?: string;

  @ApiPropertyOptional({ example: '2026-10-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ example: '2026-10-08T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  until?: string;
}

@ApiTags('search')
@ApiBearerAuth()
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('search')
  @ApiOperation({ summary: 'Search tabs across the user sessions with optional session and time filters' })
  searchAll(@CurrentUser() user: { id: string }, @Query() dto: SearchQueryDto) {
    return this.search.run({
      userId: user.id,
      sessionId: dto.sessionId,
      q: dto.q,
      since: dto.since,
      until: dto.until,
    });
  }

  @Get('sessions/:id/search')
  @ApiOperation({ summary: 'Vector search tabs in the session by cosine distance' })
  searchTabs(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Query() dto: SearchQueryDto,
  ) {
    return this.search.run({ userId: user.id, sessionId: id, q: dto.q, since: dto.since, until: dto.until });
  }
}