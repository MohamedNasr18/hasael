import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../../generated/prisma/enums.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { UserRolesService } from '../../modules/users/services/user-roles.service.js';

interface RequestWithUser {
  user?: {
    userId?: string;
  };
}

/**
 * Enforces `@Roles(...)` metadata against the roles ASSIGNED to the user.
 *
 * This deliberately does not read the session's `activeRole`: switching the
 * active role must never grant access the user does not already own.
 *
 * This is a route-level authorization check and must run after the
 * authentication guard, so `request.user.userId` is available.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly userRoles: UserRolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const userId = request.user?.userId;

    if (!userId) {
      throw new ForbiddenException(
        'You do not have access to this role profile',
      );
    }

    const hasRole = await this.userRoles.hasAnyRole(userId, requiredRoles);

    if (!hasRole) {
      throw new ForbiddenException(
        'You do not have access to this role profile',
      );
    }

    return true;
  }
}
