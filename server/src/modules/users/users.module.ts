import { Module } from "@nestjs/common";
import { UserRolesService } from "./services/user-roles.service.js";
import { RoleAssignmentService } from "./services/role-assignment.service.js";
import { UserProfileService } from "./services/user-profile.service.js";
import { UsersController } from "./users.controller.js";
import { UsersService } from "./users.service.js";
import { UserRolesController } from "./user-roles.controller.js";
import { ProfilesController } from "./profiles.controller.js";
import { InvestorProfileService } from "./profiles/investor-profile.service.js";
import { FarmOwnerProfileService } from "./profiles/farm-owner-profile.service.js";
import { ServiceProviderProfileService } from "./profiles/service-provider-profile.service.js";
import { RolesGuard } from "../../common/guards/roles.guard.js";
@Module({
    controllers: [UserRolesController, UsersController, ProfilesController],
    providers: [
        RoleAssignmentService,
        UserRolesService,
        UserProfileService,
        UsersService,
        InvestorProfileService,
        FarmOwnerProfileService,
        ServiceProviderProfileService,
        RolesGuard,
    ],
    exports: [UserRolesService, ServiceProviderProfileService]
})
export class UserModule { }
