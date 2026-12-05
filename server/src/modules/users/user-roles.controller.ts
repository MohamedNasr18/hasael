import { AssignRoleDto } from "./dto/assign-role.dto.js";
import { RemoveRoleDto } from "./dto/remove-role.dto.js";
import { RoleAssignmentService } from "./services/role-assignment.service.js";
import { UserRolesService } from "./services/user-roles.service.js";
import { Controller, Headers, Get, Post, Body, Delete, Param, HttpCode, HttpStatus, UsePipes, ValidationPipe } from "@nestjs/common";
const roleValidationPipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true
});

// TODO(auth): @UseGuards(...) is not applied yet (the Auth module is not
// merged into this branch). It must be added on all routes (GET, POST, DELETE).
// TODO(auth): the user id is read from the temporary "x-user-id" header.
// Replace it with the authenticated request user decorator from the Auth module

@Controller("users/me/roles")
export class UserRolesController {
    constructor(
        private readonly userRolesService: UserRolesService,
        private readonly roleAssignmentService: RoleAssignmentService
    ) { }
    @Get()
    async getMyRoles(@Headers("x-user-id") userId: string) {
        return this.userRolesService.getUserRoles(userId);
    }
    @Post()
    @UsePipes(roleValidationPipe)
    async assignRole(@Headers("x-user-id") userId: string, @Body() dto: AssignRoleDto) {
        return this.roleAssignmentService.assignRole(userId, dto.role)
    }
    @Delete(":role")
    @UsePipes(roleValidationPipe)
    @HttpCode(HttpStatus.NO_CONTENT)
    async removeRole(@Headers("x-user-id") userId: string, @Param() roleDTO: RemoveRoleDto) {
        await this.roleAssignmentService.removeRole(userId, roleDTO.role)
    }
}