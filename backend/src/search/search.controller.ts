import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SearchService } from './search.service.js';

class SearchQueryDto {
  @ApiProperty({ example: 'youtube music' })
  @IsString()
  @MinLength(1, { message: 'q không được rỗng' })
  q: string;
}

@ApiTags('search')
@ApiBearerAuth()
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('sessions/:id/search')
  @ApiOperation({ summary: 'Vector search tabs trong session theo cosine distance' })
  searchTabs(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Query() dto: SearchQueryDto,
  ) {
    return this.search.search(id, user.id, dto.q);
  }
}