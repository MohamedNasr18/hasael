import { Module } from "@nestjs/common";
import { UserRolesService } from "./services/user-roles.service.js";
import { RoleAssignmentService } from "./services/role-assignment.service.js";
import { UserProfileService } from "./services/user-profile.service.js";
import { UsersController } from "./users.controller.js";
import { UsersService } from "./users.service.js";
import { UserRolesController } from "./user-roles.controller.js";
@Module({
    controllers: [UserRolesController, UsersController],
    providers: [RoleAssignmentService, UserRolesService, UserProfileService, UsersService],
    exports: [UserRolesService]
})
export class UserModule { }
