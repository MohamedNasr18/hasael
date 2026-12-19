import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Max,
} from 'class-validator';
import { QueryInvestmentsDto } from './query-investments.dto.js';

export const portfolioSorts = [
  'newest',
  'oldest',
  'highest',
  'lowest',
] as const;
export type PortfolioSort = (typeof portfolioSorts)[number];

export class QueryPortfolioDto extends QueryInvestmentsDto {
  @Max(1000000)
  override page: number = 1;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsUUID()
  farmId?: string;

  @IsIn(portfolioSorts)
  sort: PortfolioSort = 'newest';
}
