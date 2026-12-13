import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export const DEFAULT_INVESTMENTS_PAGE_SIZE = 20;
export const MAX_INVESTMENTS_PAGE_SIZE = 100;

export class QueryInvestmentsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_INVESTMENTS_PAGE_SIZE)
  limit: number = DEFAULT_INVESTMENTS_PAGE_SIZE;
}
