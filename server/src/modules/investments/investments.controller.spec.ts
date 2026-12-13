import { describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { Role } from '../../generated/prisma/enums.js';
import { InvestmentsController } from './investments.controller.js';

const rolesOf = (property: keyof InvestmentsController) => {
  const handler = Object.getOwnPropertyDescriptor(
    InvestmentsController.prototype,
    property,
  )?.value;

  return Reflect.getMetadata(ROLES_KEY, handler) as Role[] | undefined;
};

describe('InvestmentsController', () => {
  const investments = {
    reserve: vi.fn(),
    cancel: vi.fn(),
    listMine: vi.fn(),
    getMine: vi.fn(),
    listForOpportunity: vi.fn(),
    listAll: vi.fn(),
  };
  const controller = new InvestmentsController(investments as never);

  it('reserves units for the authenticated investor', () => {
    const dto = { opportunityId: 'opp-1', units: 5 };
    investments.reserve.mockReturnValue('reserved');

    expect(controller.reserve('investor-1', dto as never)).toBe('reserved');
    expect(investments.reserve).toHaveBeenCalledWith('investor-1', dto);
  });

  it('cancels the authenticated investor reservation', () => {
    investments.cancel.mockReturnValue('cancelled');

    expect(controller.cancel('investor-1', 'inv-1')).toBe('cancelled');
    expect(investments.cancel).toHaveBeenCalledWith('investor-1', 'inv-1');
  });

  it('scopes reads to the authenticated investor', () => {
    const query = { page: 1, limit: 20 };
    investments.listMine.mockReturnValue('list');
    investments.getMine.mockReturnValue('one');

    expect(controller.listMine('investor-1', query as never)).toBe('list');
    expect(controller.getMine('investor-1', 'inv-1')).toBe('one');

    expect(investments.listMine).toHaveBeenCalledWith('investor-1', query);
    expect(investments.getMine).toHaveBeenCalledWith('investor-1', 'inv-1');
  });

  it('lists received investments for the acting farm owner', () => {
    const query = { page: 1, limit: 20 };
    investments.listForOpportunity.mockReturnValue('received');

    expect(
      controller.listForOpportunity('owner-1', 'opp-1', query as never),
    ).toBe('received');
    expect(investments.listForOpportunity).toHaveBeenCalledWith(
      'owner-1',
      'opp-1',
      query,
    );
  });

  it('lists every investment for an admin', () => {
    const query = { page: 1, limit: 20 };
    investments.listAll.mockReturnValue('all');

    expect(controller.listAll(query as never)).toBe('all');
    expect(investments.listAll).toHaveBeenCalledWith(query);
  });

  it('exposes no route for the internal payment step', () => {
    expect('markPaid' in InvestmentsController.prototype).toBe(false);
  });

  it('requires INVESTOR for reservation, cancellation and the investor reads', () => {
    expect(rolesOf('reserve')).toEqual([Role.INVESTOR]);
    expect(rolesOf('cancel')).toEqual([Role.INVESTOR]);
    expect(rolesOf('listMine')).toEqual([Role.INVESTOR]);
    expect(rolesOf('getMine')).toEqual([Role.INVESTOR]);
  });

  it('requires FARM_OWNER for received investments and ADMIN for all', () => {
    expect(rolesOf('listForOpportunity')).toEqual([Role.FARM_OWNER]);
    expect(rolesOf('listAll')).toEqual([Role.ADMIN]);
  });
});
