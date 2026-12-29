import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SavingsEventDto {
  @IsUUID()
  id!: string;

  @IsIn(['close', 'suspend', 'reopen'])
  kind!: 'close' | 'suspend' | 'reopen';

  @IsUrl({ require_tld: false, require_protocol: true, protocols: ['http', 'https'] })
  url!: string;

  @IsString()
  @MaxLength(200)
  domain!: string;

  @IsNumber()
  @Min(0)
  @Max(10000)
  mb!: number;

  @IsDateString()
  occurredAt!: string;
}

export class CreateSavingsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SavingsEventDto)
  events!: SavingsEventDto[];
}
