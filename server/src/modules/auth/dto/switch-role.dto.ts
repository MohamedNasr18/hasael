import { IsIn } from 'class-validator';
import { Role } from '../../../generated/prisma/enums.js';

export class SwitchRoleDto {
  @IsIn(['ADMIN', 'FARM_OWNER', 'INVESTOR', 'SERVICE_PROVIDER'])
  role: Role;
}
