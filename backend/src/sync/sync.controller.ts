import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsArray, IsISO8601, IsOptional, IsString, IsUrl, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SyncService } from './sync.service.js';

class TabInputDto {
  @ApiProperty({ example: 'YouTube' })
  @IsString()
  @MinLength(1)
  title: string;

  @ApiProperty({ example: 'https://youtube.com' })
  @IsUrl({ require_tld: false, require_protocol: true, protocols: ['http', 'https'] })
  url: string;

  // Chrome returns favIconUrl as http(s), data:image/… (base64) or chrome://… — so a plain string is enough, it need not be a valid URL
  @ApiProperty({ example: 'https://youtube.com/favicon.ico', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  favIconUrl?: string;

  @ApiProperty({ example: 'Research', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  groupTitle?: string;

  @ApiProperty({ example: '2026-10-01T12:00:00.000Z', required: false })
  @IsOptional()
  @IsISO8601()
  lastAccessedAt?: string;
}

class SyncTabsDto {
  @ApiProperty({ type: [TabInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TabInputDto)
  tabs: TabInputDto[];
}

@ApiTags('sync')
@ApiBearerAuth()
@Controller()
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post('sessions/:id/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Merge tabs into a session. Creates tabs that are new, refreshes title/favIconUrl on known ones, and files each tab into the group named by its groupTitle, with one asymmetry: a new tab with no groupTitle goes to Synced, a known tab with no groupTitle stays where it is. A known tab is moved only when groupTitle names a different group. Never deletes tabs.',
  })
  syncTabs(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: SyncTabsDto,
  ) {
    return this.sync.syncTabs(id, user.id, dto.tabs);
  }
}