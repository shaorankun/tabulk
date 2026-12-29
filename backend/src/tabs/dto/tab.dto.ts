import { IsInt, IsOptional, IsString, IsUrl, Min, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateTabDto {
  @ApiProperty({ example: 'YouTube' })
  @IsString()
  @MinLength(1)
  title: string;

  @ApiProperty({ example: 'https://youtube.com' })
  @IsUrl({ require_tld: false, require_protocol: true, protocols: ['http', 'https'] })
  url: string;
}

export class MoveTabDto {
  @ApiPropertyOptional({ example: 'cmuyz', description: 'Omit to reorder inside the current group' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  groupId?: string;

  @ApiPropertyOptional({ example: 2, description: 'Absent or too large means append' })
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}