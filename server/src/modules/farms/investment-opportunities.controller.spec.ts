import { describe, expect, it, vi } from 'vitest';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { InvestmentOpportunitiesController } from './investment-opportunities.controller.js';

const rolesOf = (property: keyof InvestmentOpportunitiesController) => {
  const handler = Object.getOwnPropertyDescriptor(
    InvestmentOpportunitiesController.prototype,
    property,
  )?.value;

  return Reflect.getMetadata(ROLES_KEY, handler) as Role[] | undefined;
};

const guardsOf = (property: keyof InvestmentOpportunitiesController) =>
  Reflect.getMetadata(
    GUARDS_METADATA,
    Object.getOwnPropertyDescriptor(
      InvestmentOpportunitiesController.prototype,
      property,
    )?.value,
  ) as unknown[] | undefined;

describe('InvestmentOpportunitiesController', () => {
  const opportunities = {
    create: vi.fn(),
    findAllForFarm: vi.fn(),
    findPending: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    submit: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  const controller = new InvestmentOpportunitiesController(
    opportunities as never,
  );

  it('restricts owner actions to the FARM_OWNER role', () => {
    expect(rolesOf('create')).toEqual([Role.FARM_OWNER]);
    expect(rolesOf('update')).toEqual([Role.FARM_OWNER]);
    expect(rolesOf('remove')).toEqual([Role.FARM_OWNER]);
    expect(rolesOf('submit')).toEqual([Role.FARM_OWNER]);
  });

  it('requires the active role for owner-scoped actions only', () => {
    for (const method of [
      'create',
      'update',
      'remove',
      'submit',
      'close',
      'cancel',
    ] as const)
      expect(guardsOf(method)).toContain(ActiveRoleGuard);
    for (const method of [
      'findAllForFarm',
      'findOne',
      'findPending',
      'approve',
      'reject',
    ] as const)
      expect(guardsOf(method)).toBeUndefined();
  });

  it('restricts review actions to admins', () => {
    expect(rolesOf('findPending')).toEqual([Role.ADMIN]);
    expect(rolesOf('approve')).toEqual([Role.ADMIN]);
    expect(rolesOf('reject')).toEqual([Role.ADMIN]);
  });

  it('lets owners and admins close or cancel', () => {
    expect(rolesOf('close')).toEqual([Role.FARM_OWNER, Role.ADMIN]);
    expect(rolesOf('cancel')).toEqual([Role.FARM_OWNER, Role.ADMIN]);
  });

  it('leaves reading open to any authenticated user', () => {
    expect(rolesOf('findOne')).toBeUndefined();
    expect(rolesOf('findAllForFarm')).toBeUndefined();
  });

  it('delegates to the service with the user id and route params', () => {
    const dto = { title: 'Round 1' };
    opportunities.create.mockReturnValue('created');
    opportunities.findAllForFarm.mockReturnValue('list');
    opportunities.findOne.mockReturnValue('one');
    opportunities.update.mockReturnValue('updated');
    opportunities.remove.mockReturnValue('removed');
    opportunities.submit.mockReturnValue('submitted');
    opportunities.approve.mockReturnValue('approved');
    opportunities.reject.mockReturnValue('rejected');
    opportunities.close.mockReturnValue('closed');
    opportunities.cancel.mockReturnValue('cancelled');
    opportunities.findPending.mockReturnValue('pending');

    const query = { page: 1, limit: 20 };

    expect(controller.create('owner-1', 'farm-1', dto as never)).toBe(
      'created',
    );
    expect(opportunities.create).toHaveBeenCalledWith('owner-1', 'farm-1', dto);

    expect(controller.findAllForFarm('user-1', 'farm-1', query)).toBe('list');
    expect(opportunities.findAllForFarm).toHaveBeenCalledWith(
      'user-1',
      'farm-1',
      query,
    );

    expect(controller.findPending(query)).toBe('pending');
    expect(opportunities.findPending).toHaveBeenCalledWith(query);

    expect(controller.findOne('user-1', 'opp-1')).toBe('one');
    expect(opportunities.findOne).toHaveBeenCalledWith('user-1', 'opp-1');

    expect(controller.update('owner-1', 'opp-1', dto as never)).toBe('updated');
    expect(opportunities.update).toHaveBeenCalledWith('owner-1', 'opp-1', dto);

    expect(controller.remove('owner-1', 'opp-1')).toBe('removed');
    expect(opportunities.remove).toHaveBeenCalledWith('owner-1', 'opp-1');

    expect(controller.submit('owner-1', 'opp-1')).toBe('submitted');
    expect(opportunities.submit).toHaveBeenCalledWith('owner-1', 'opp-1');

    expect(controller.approve('admin-1', 'opp-1')).toBe('approved');
    expect(opportunities.approve).toHaveBeenCalledWith('admin-1', 'opp-1');

    expect(
      controller.reject('admin-1', 'opp-1', { rejectionReason: 'No' }),
    ).toBe('rejected');
    expect(opportunities.reject).toHaveBeenCalledWith('admin-1', 'opp-1', {
      rejectionReason: 'No',
    });

    expect(controller.close('owner-1', 'FARM_OWNER', 'opp-1')).toBe('closed');
    expect(opportunities.close).toHaveBeenCalledWith(
      'owner-1',
      'opp-1',
      'FARM_OWNER',
    );

    expect(controller.cancel('owner-1', 'ADMIN', 'opp-1')).toBe('cancelled');
    expect(opportunities.cancel).toHaveBeenCalledWith(
      'owner-1',
      'opp-1',
      'ADMIN',
    );
  });
});
