import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { ServiceRequestStatus } from '../../../generated/prisma/enums.js';

export const DEFAULT_SERVICE_REQUESTS_PAGE_SIZE = 20;
export const MAX_SERVICE_REQUESTS_PAGE_SIZE = 100;

export class QueryServiceRequestsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SERVICE_REQUESTS_PAGE_SIZE)
  limit: number = DEFAULT_SERVICE_REQUESTS_PAGE_SIZE;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsEnum(ServiceRequestStatus)
  status?: ServiceRequestStatus;

  @ValidateIf((_obj, value) => value !== undefined)
  @IsUUID()
  listingId?: string;
}
