import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/enums.js';
import { UserRolesService } from '../../modules/users/services/user-roles.service.js';
import { ActiveRoleGuard } from './active-role.guard.js';

const context = (user?: { userId?: string; activeRole?: Role | null }) =>
  ({
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as never;

function setup(allowed: Role[] | undefined, assigned: Role[]) {
  const userRoles = {
    hasRole: vi.fn((_id: string, role: Role) =>
      Promise.resolve(assigned.includes(role)),
    ),
  };
  const guard = new ActiveRoleGuard(
    {
      getAllAndOverride: vi.fn().mockReturnValue(allowed),
    } as unknown as Reflector,
    userRoles as unknown as UserRolesService,
  );
  return { guard, userRoles };
}

describe('ActiveRoleGuard', () => {
  it('allows an assigned and active FARM_OWNER', async () => {
    const { guard, userRoles } = setup([Role.FARM_OWNER], [Role.FARM_OWNER]);
    await expect(
      guard.canActivate(context({ userId: 'u', activeRole: Role.FARM_OWNER })),
    ).resolves.toBe(true);
    expect(userRoles.hasRole).toHaveBeenCalledWith('u', Role.FARM_OWNER);
  });

  it('rejects an assigned FARM_OWNER acting as INVESTOR', async () => {
    const { guard, userRoles } = setup(
      [Role.FARM_OWNER, Role.ADMIN],
      [Role.FARM_OWNER, Role.INVESTOR],
    );
    await expect(
      guard.canActivate(context({ userId: 'u', activeRole: Role.INVESTOR })),
    ).rejects.toThrow(ForbiddenException);
    expect(userRoles.hasRole).not.toHaveBeenCalled();
  });

  it('rejects an active role that is no longer assigned', async () => {
    const { guard } = setup([Role.FARM_OWNER], [Role.INVESTOR]);
    await expect(
      guard.canActivate(context({ userId: 'u', activeRole: Role.FARM_OWNER })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows ADMIN only when ADMIN is listed, assigned and active', async () => {
    const listed = setup([Role.FARM_OWNER, Role.ADMIN], [Role.ADMIN]);
    await expect(
      listed.guard.canActivate(
        context({ userId: 'a', activeRole: Role.ADMIN }),
      ),
    ).resolves.toBe(true);
    const unlisted = setup([Role.FARM_OWNER], [Role.ADMIN]);
    await expect(
      unlisted.guard.canActivate(
        context({ userId: 'a', activeRole: Role.ADMIN }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('fails closed without a user, an active role or role metadata', async () => {
    const { guard } = setup([Role.FARM_OWNER], [Role.FARM_OWNER]);
    for (const user of [
      undefined,
      { activeRole: Role.FARM_OWNER },
      { userId: 'u', activeRole: null },
      { userId: 'u' },
    ])
      await expect(guard.canActivate(context(user))).rejects.toThrow(
        ForbiddenException,
      );
    for (const allowed of [undefined, []]) {
      const unscoped = setup(allowed, [Role.FARM_OWNER]);
      await expect(
        unscoped.guard.canActivate(
          context({ userId: 'u', activeRole: Role.FARM_OWNER }),
        ),
      ).rejects.toThrow(ForbiddenException);
    }
  });
});
