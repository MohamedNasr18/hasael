import { PrismaService } from "../../../database/prisma.service.js";
import { ForbiddenException, ConflictException, Injectable, NotFoundException, BadRequestException } from "@nestjs/common";
import { Role } from "../../../generated/prisma/enums.js";
import { UserRolesService } from "./user-roles.service.js";
@Injectable()
export class RoleAssignmentService {
    constructor(private readonly prisma: PrismaService) { }
    async assignRole(userId: string, role: Role) {
        if (role === Role.ADMIN)
            throw new ForbiddenException("You cannot assign the ADMIN role to yourself");
        const existRole = await this.prisma.userRole.findUnique({ where: { userId_role: { userId, role } } })
        if (existRole)
            throw new ConflictException('Role is already assigned');
        return this.prisma.userRole.create({
            data: { userId, role }
        })
    }
    async removeRole(userId: string, role: Role) {
        await this.prisma.$transaction(async (tx) => {
            const hasRole = await tx.userRole.findUnique({ where: { userId_role: { userId, role } } })
            if (!hasRole)
                throw new NotFoundException("Role is not assigned to this user");
            const rolesCount = await tx.userRole.count({ where: { userId } })
            if (rolesCount === 1)
                throw new BadRequestException("You cannot remove your last role");
            await tx.userRole.delete({
                where: { userId_role: { userId, role } }
            })
            await tx.userSession.updateMany({
                where: { userId, activeRole: role },
                data: { activeRole: null }
            })
        })
    }
}