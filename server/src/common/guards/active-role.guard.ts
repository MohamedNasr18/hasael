import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../../generated/prisma/enums.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { UserRolesService } from '../../modules/users/services/user-roles.service.js';

/**
 * Role-scoped operations act in the session's active role. Use after
 * JwtAuthGuard with @Roles(...): the active role must be one of the listed
 * roles and still be assigned to the user. RolesGuard alone only proves that
 * some listed role is assigned, whatever role the session is acting in.
 */
@Injectable()
export class ActiveRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly userRoles: UserRolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    // Fail closed: this guard is only meaningful with an explicit role list.
    if (!allowed?.length) throw new ForbiddenException('Role not permitted');

    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: Partial<AuthenticatedUser> }>();
    const role = user?.activeRole;
    if (
      !user?.userId ||
      !role ||
      !allowed.includes(role) ||
      !(await this.userRoles.hasRole(user.userId, role))
    )
      throw new ForbiddenException(
        'Switch to an allowed active role to perform this action',
      );
    return true;
  }
}
