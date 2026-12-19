import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { FarmType, InvestmentStatus } from '../../../generated/prisma/enums.js';
import { trim } from '../../../common/transformers/trim.js';

class OwnerPage {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 21474836 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(21474836)
  page = 1;
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  search?: string;
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}
const farmSort = ['createdAt', 'name', 'sizeInHectares'] as const;
const opportunitySort = [
  'createdAt',
  'title',
  'investmentDeadline',
  'expectedHarvestDate',
  'unitPrice',
] as const;

export class QueryOwnerFarmsDto extends OwnerPage {
  @ApiPropertyOptional({ enum: FarmType })
  @IsOptional()
  @IsEnum(FarmType)
  farmType?: FarmType;
  @ApiPropertyOptional({ enum: [...farmSort], default: 'createdAt' })
  @IsIn(farmSort)
  sortBy: (typeof farmSort)[number] = 'createdAt';
}
export class QueryOwnerOpportunitiesDto extends OwnerPage {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  farmId?: string;
  @ApiPropertyOptional({ enum: InvestmentStatus })
  @IsOptional()
  @IsEnum(InvestmentStatus)
  status?: InvestmentStatus;
  @ApiPropertyOptional({ enum: [...opportunitySort], default: 'createdAt' })
  @IsIn(opportunitySort)
  sortBy: (typeof opportunitySort)[number] = 'createdAt';
}
