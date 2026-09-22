import { IsString, IsUrl, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateTabDto {
  @ApiProperty({ example: 'YouTube' })
  @IsString()
  @MinLength(1)
  title: string;

  @ApiProperty({ example: 'https://youtube.com' })
  @IsUrl()
  url: string;
}