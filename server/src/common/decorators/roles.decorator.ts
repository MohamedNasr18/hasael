import { SetMetadata } from '@nestjs/common';
import type { Role } from '../../generated/prisma/enums.js';

export const ROLES_KEY = 'roles';

/**
 * Requires the user to have one of the given roles ASSIGNED.
 *
 * Enforced by `RolesGuard`, which must run after `JwtAuthGuard` so that
 * `request.user.userId` is populated. The session's `activeRole` is not used,
 * so switching the active role never grants a role the user does not own.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
