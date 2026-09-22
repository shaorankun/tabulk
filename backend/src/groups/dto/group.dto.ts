import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class GroupNameDto {
  @ApiProperty({ example: 'Work tabs' })
  @IsString()
  @MinLength(1)
  name: string;
}