import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/enums.js';
import { UserRolesService } from '../../modules/users/services/user-roles.service.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

const handler = () => undefined;
const controller = class {};

function createContext(user?: {
  userId?: string;
  activeRole?: Role | null;
}) {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as never;
}

function setup(requiredRoles: Role[] | undefined, hasRole = false) {
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(requiredRoles),
  };
  const userRoles = {
    hasAnyRole: vi.fn().mockResolvedValue(hasRole),
  };
  const guard = new RolesGuard(
    reflector as unknown as Reflector,
    userRoles as unknown as UserRolesService,
  );

  return { guard, reflector, userRoles };
}

describe('RolesGuard', () => {
  it('allows routes that declare no role metadata', async () => {
    const { guard } = setup(undefined);

    await expect(
      guard.canActivate(createContext({ userId: 'user-1' })),
    ).resolves.toBe(true);
  });

  it('reads metadata from the handler and the controller', async () => {
    const { guard, reflector } = setup([Role.INVESTOR], true);

    await guard.canActivate(createContext({ userId: 'user-1' }));

    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(ROLES_KEY, [
      handler,
      controller,
    ]);
  });

  it('allows when the role is assigned to the user', async () => {
    const { guard, userRoles } = setup([Role.INVESTOR], true);

    await expect(
      guard.canActivate(createContext({ userId: 'user-1' })),
    ).resolves.toBe(true);
    expect(userRoles.hasAnyRole).toHaveBeenCalledWith('user-1', [
      Role.INVESTOR,
    ]);
  });

  it('ignores the session active role', async () => {
    const { guard } = setup([Role.INVESTOR], false);

    await expect(
      guard.canActivate(
        createContext({ userId: 'user-1', activeRole: Role.INVESTOR }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects when the role is not assigned', async () => {
    const { guard } = setup([Role.INVESTOR], false);

    await expect(
      guard.canActivate(createContext({ userId: 'user-1' })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects when the authenticated user is missing', async () => {
    const { guard, userRoles } = setup([Role.SERVICE_PROVIDER], true);

    await expect(guard.canActivate(createContext(undefined))).rejects.toThrow(
      ForbiddenException,
    );
    expect(userRoles.hasAnyRole).not.toHaveBeenCalled();
  });
});
