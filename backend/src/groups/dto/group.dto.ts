import { ArrayNotEmpty, IsArray, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class GroupNameDto {
  @ApiProperty({ example: 'Work tabs' })
  @IsString()
  @MinLength(1)
  name: string;
}

export class GroupOrderDto {
  @ApiProperty({ example: ['cmt1', 'cmt2'], type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  tabIds: string[];
}
