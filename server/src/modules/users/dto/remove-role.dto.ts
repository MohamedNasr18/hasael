import { Role } from "../../../generated/prisma/enums.js";
import { IsEnum } from "class-validator";
export class RemoveRoleDto {
    @IsEnum(Role)
    role: Role;
}