import { describe, expect, it, vi } from 'vitest';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { FarmsController } from './farms.controller.js';

const rolesOf = (property: keyof FarmsController) => {
  const handler = Object.getOwnPropertyDescriptor(
    FarmsController.prototype,
    property,
  )?.value;

  return Reflect.getMetadata(ROLES_KEY, handler) as Role[] | undefined;
};

const guardsOf = (property: keyof FarmsController) =>
  Reflect.getMetadata(
    GUARDS_METADATA,
    Object.getOwnPropertyDescriptor(FarmsController.prototype, property)?.value,
  ) as unknown[] | undefined;

describe('FarmsController', () => {
  const farms = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };
  const controller = new FarmsController(farms as never);

  it('delegates create/update/delete to the service with the user id', () => {
    const createDto = { name: 'Farm', farmType: 'CROPS' };
    const updateDto = { name: 'Renamed' };
    farms.create.mockReturnValue('created');
    farms.update.mockReturnValue('updated');
    farms.remove.mockReturnValue('removed');

    expect(controller.create('user-1', createDto as never)).toBe('created');
    expect(
      controller.update('user-1', 'FARM_OWNER', 'farm-1', updateDto as never),
    ).toBe('updated');
    expect(controller.remove('user-1', 'FARM_OWNER', 'farm-1')).toBe('removed');

    expect(farms.create).toHaveBeenCalledWith('user-1', createDto);
    expect(farms.update).toHaveBeenCalledWith(
      'user-1',
      'farm-1',
      updateDto,
      'FARM_OWNER',
    );
    expect(farms.remove).toHaveBeenCalledWith('user-1', 'farm-1', 'FARM_OWNER');
  });

  it('delegates reads to the service', () => {
    const query = { page: 1, limit: 20 };
    farms.findAll.mockReturnValue('list');
    farms.findOne.mockReturnValue('one');

    expect(controller.findAll(query as never, 'owner')).toBe('list');
    expect(controller.findOne('farm-1', 'owner')).toBe('one');

    expect(farms.findAll).toHaveBeenCalledWith(query, 'owner');
    expect(farms.findOne).toHaveBeenCalledWith('farm-1', 'owner');
  });

  it('requires FARM_OWNER or ADMIN for writes only', () => {
    expect(rolesOf('create')).toEqual([Role.FARM_OWNER, Role.ADMIN]);
    expect(rolesOf('update')).toEqual([Role.FARM_OWNER, Role.ADMIN]);
    expect(rolesOf('remove')).toEqual([Role.FARM_OWNER, Role.ADMIN]);

    for (const method of ['create', 'update', 'remove'] as const)
      expect(guardsOf(method)).toContain(ActiveRoleGuard);
    expect(guardsOf('findAll')).toBeUndefined();

    expect(rolesOf('findAll')).toBeUndefined();
    expect(rolesOf('findOne')).toBeUndefined();
  });
});
