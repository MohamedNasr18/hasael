import { AssignRoleDto } from "./dto/assign-role.dto.js";
import { RemoveRoleDto } from "./dto/remove-role.dto.js";
import { RoleAssignmentService } from "./services/role-assignment.service.js";
import { UserRolesService } from "./services/user-roles.service.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { Controller, Get, Post, Body, Delete, Param, HttpCode, HttpStatus, UsePipes, ValidationPipe, UseGuards, Req } from "@nestjs/common";
const roleValidationPipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true
});

@Controller("users/me/roles")
@UseGuards(JwtAuthGuard)
export class UserRolesController {
    constructor(
        private readonly userRolesService: UserRolesService,
        private readonly roleAssignmentService: RoleAssignmentService
    ) { }
    @Get()
    async getMyRoles(@Req() request: { user: { userId: string } }) {
        const userId = request.user.userId;
        const roles = await this.userRolesService.getUserRoles(userId);
        return {
            message: "Roles retrieved successfully",
            roles
        };
    }
    @Post()
    @UsePipes(roleValidationPipe)
    async assignRole(
        @Req() request: { user: { userId: string } },
        @Body() dto: AssignRoleDto
    ) {
        const userId = request.user.userId;
        const assignedRole = await this.roleAssignmentService.assignRole(userId, dto.role);
        return {
            message: "Role assigned successfully",
            role: assignedRole.role
        };
    }
    @Delete(":role")
    @UsePipes(roleValidationPipe)
    @HttpCode(HttpStatus.OK)
    async removeRole(
        @Req() request: { user: { userId: string } },
        @Param() roleDTO: RemoveRoleDto
    ) {
        const userId = request.user.userId;
        await this.roleAssignmentService.removeRole(userId, roleDTO.role)
        return {
            message: "Role removed successfully",
            role: roleDTO.role
        };
    }
}