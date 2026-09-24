import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString, IsUrl, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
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

  // Chrome trả favIconUrl dạng http(s), data:image/… (base64) hoặc chrome://… — nên chỉ cần string, không bắt buộc URL hợp lệ
  @ApiProperty({ example: 'https://youtube.com/favicon.ico', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  favIconUrl?: string;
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
  @ApiOperation({ summary: 'Gộp (merge) tabs vào session — append-only, upsert title/favIconUrl, không xóa tab cũ' })
  syncTabs(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Body() dto: SyncTabsDto,
  ) {
    return this.sync.syncTabs(id, user.id, dto.tabs);
  }
}