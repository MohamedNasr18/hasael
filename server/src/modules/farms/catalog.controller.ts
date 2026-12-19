import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsEnum,
  IsOptional,
  IsIn,
  MaxLength,
  ArrayMaxSize,
  IsNumber,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { FarmType } from '../../generated/prisma/enums.js';
import { CatalogService } from './catalog.service.js';

const repeated = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value : [value];
const numberParam = ({ value }: { value: unknown }) =>
  typeof value === 'string' &&
  /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
    ? Number(value)
    : NaN;

export class CatalogQuery {
  @IsOptional() @IsString() @MaxLength(250) q?: string;
  @IsOptional()
  @Transform(repeated)
  @ArrayMaxSize(6)
  @IsEnum(FarmType, { each: true })
  category?: FarmType[];
  @IsOptional()
  @Transform(repeated)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(250, { each: true })
  location?: string[];
  @IsOptional() @Transform(numberParam) @IsNumber() @Min(0) minArea?: number;
  @IsOptional() @Transform(numberParam) @IsNumber() @Min(0) maxArea?: number;
  @IsOptional() @Transform(numberParam) @IsNumber() minReturn?: number;
  @IsOptional() @Transform(numberParam) @IsNumber() maxReturn?: number;
  @IsOptional()
  @IsIn(['default', 'area-asc', 'area-desc', 'return-asc', 'return-desc'])
  sort?: string;
  @Transform(numberParam) @IsInt() @Min(1) @Max(1000000) page = 1;
  @Transform(numberParam) @IsInt() @Min(1) @Max(100) pageSize = 6;
}

@Controller('investment-opportunities/catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}
  @Get() list(@Query() query: CatalogQuery) {
    return this.catalog.list(query);
  }
  @Get(':id') detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.detail(id);
  }
}
