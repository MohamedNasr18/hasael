import { PrismaService } from "../../../database/prisma.service.js";
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/prisma/client.js";
import { Role } from "../../../generated/prisma/enums.js";
import { ensureRoleProfile } from "../profiles/profile-provisioning.js";

@Injectable()
export class RoleAssignmentService {
    constructor(private readonly prisma: PrismaService) { }

    async assignRole(userId: string, role: Role) {
        if (role === Role.ADMIN) {
            throw new ForbiddenException("You cannot assign the ADMIN role to yourself");
        }

        try {
            return await this.prisma.$transaction(async (tx) => {
                const userRole = await tx.userRole.create({
                    data: { userId, role },
                });

                // The role and its profile are created together, so a role
                // never exists without its profile. Safe to call repeatedly.
                await ensureRoleProfile(tx, userId, role);

                return userRole;
            });
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError) {
                if (error.code === 'P2002') {
                    throw new ConflictException('Role is already assigned');
                }
                if (error.code === 'P2003') {
                    throw new NotFoundException('User not found');
                }
            }
            throw error;
        }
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
