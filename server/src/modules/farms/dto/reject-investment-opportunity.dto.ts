import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { trim } from '../../../common/transformers/trim.js';

export class RejectInvestmentOpportunityDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  rejectionReason!: string;
}
