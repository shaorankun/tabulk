import { IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateSessionDto {
  @ApiProperty({ example: 'Work tabs' })
  @IsString()
  @MinLength(1)
  name: string;
}
