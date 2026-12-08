import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/enums.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

const handler = () => undefined;
const controller = class {};

function createContext(user?: { activeRole?: Role | null }) {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as never;
}

function setup(requiredRoles?: Role[]) {
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(requiredRoles),
  };
  const guard = new RolesGuard(reflector as unknown as Reflector);

  return { guard, reflector };
}

describe('RolesGuard', () => {
  it('allows routes that declare no role metadata', () => {
    const { guard } = setup(undefined);

    expect(guard.canActivate(createContext({ activeRole: null }))).toBe(true);
  });

  it('reads metadata from the handler and the controller', () => {
    const { guard, reflector } = setup([Role.INVESTOR]);

    guard.canActivate(createContext({ activeRole: Role.INVESTOR }));

    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(ROLES_KEY, [
      handler,
      controller,
    ]);
  });

  it('allows when the session active role matches', () => {
    const { guard } = setup([Role.INVESTOR]);

    expect(guard.canActivate(createContext({ activeRole: Role.INVESTOR }))).toBe(
      true,
    );
  });

  it('allows when the active role matches one of several required roles', () => {
    const { guard } = setup([Role.INVESTOR, Role.FARM_OWNER]);

    expect(guard.canActivate(createContext({ activeRole: Role.FARM_OWNER }))).toBe(
      true,
    );
  });

  it('rejects when the active role differs', () => {
    const { guard } = setup([Role.INVESTOR]);

    expect(() =>
      guard.canActivate(createContext({ activeRole: Role.FARM_OWNER })),
    ).toThrow(ForbiddenException);
  });

  it('rejects when there is no active role', () => {
    const { guard } = setup([Role.INVESTOR]);

    expect(() =>
      guard.canActivate(createContext({ activeRole: null })),
    ).toThrow(ForbiddenException);
  });

  it('rejects when the authenticated user is missing', () => {
    const { guard } = setup([Role.SERVICE_PROVIDER]);

    expect(() => guard.canActivate(createContext(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
