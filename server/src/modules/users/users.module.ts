import { Module } from "@nestjs/common";
import { UserRolesService } from "./services/user-roles.service.js";
import { RoleAssignmentService } from "./services/role-assignment.service.js";
import { UserRolesController } from "./user-roles.controller.js";
@Module({
    controllers: [UserRolesController],
    providers: [RoleAssignmentService, UserRolesService],
    exports: [UserRolesService]
})
export class UserModule { }
