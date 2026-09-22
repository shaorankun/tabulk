import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsString, IsUrl, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { SyncService } from './sync.service.js';

class TabInputDto {
  @ApiProperty({ example: 'YouTube' })
  @IsString()
  @MinLength(1)
  title: string;

  @ApiProperty({ example: 'https://youtube.com' })
  @IsUrl()
  url: string;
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
  @ApiOperation({ summary: 'Overwrite toàn bộ tabs của session bằng danh sách hiện tại' })
  syncTabs(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: SyncTabsDto,
  ) {
    return this.sync.syncTabs(id, user.id, dto.tabs);
  }
}