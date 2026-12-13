import { Type } from 'class-transformer';
import { IsInt, IsUUID, Min } from 'class-validator';

export class ReserveInvestmentDto {
  @IsUUID()
  opportunityId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  units!: number;
}
