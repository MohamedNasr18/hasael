import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../database/prisma.service.js";
import { Role } from "../../../generated/prisma/enums.js";
@Injectable()
export class UserRolesService {
    constructor(private readonly prisma: PrismaService) { }
    // Retrieves all roles assigned to a specific user
    async getUserRoles(userId: string) {
        const userRoles = await this.prisma.userRole.findMany({
            where: { userId },

        })
        return userRoles.map((ur) => ur.role)
    }
    // Checks whether a user has a specific role or not
    async hasRole(userId: string, role: Role) {
        const userRole = await this.prisma.userRole.findUnique({
            where: { userId_role: { userId, role } }
        })
        return userRole !== null
    }
}