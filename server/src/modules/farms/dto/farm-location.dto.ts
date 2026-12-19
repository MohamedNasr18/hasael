import { IsLatitude, IsLongitude, IsNumber, ValidateIf } from 'class-validator';

/**
 * Coordinates travel as a pair: both numbers sets the location, both `null`
 * clears it (PATCH), and any other combination is invalid.
 */
function locationProvided(farm: FarmLocationDto) {
  if (farm.latitude === null && farm.longitude === null) return false;
  return farm.latitude !== undefined || farm.longitude !== undefined;
}

export class FarmLocationDto {
  @ValidateIf((farm: FarmLocationDto) => locationProvided(farm))
  @IsNumber()
  @IsLatitude()
  latitude?: number | null;

  @ValidateIf((farm: FarmLocationDto) => locationProvided(farm))
  @IsNumber()
  @IsLongitude()
  longitude?: number | null;
}
