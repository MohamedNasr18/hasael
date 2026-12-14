import { describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { Role } from '../../generated/prisma/enums.js';
import { ServiceRequestsController } from './service-requests.controller.js';

const rolesOf = (property: keyof ServiceRequestsController) => {
  const handler = Object.getOwnPropertyDescriptor(
    ServiceRequestsController.prototype,
    property,
  )?.value;

  return Reflect.getMetadata(ROLES_KEY, handler) as Role[] | undefined;
};

describe('ServiceRequestsController', () => {
  const requests = {
    create: vi.fn(),
    listMine: vi.fn(),
    listReceived: vi.fn(),
    listAll: vi.fn(),
    getOne: vi.fn(),
    cancel: vi.fn(),
    accept: vi.fn(),
    reject: vi.fn(),
    start: vi.fn(),
    complete: vi.fn(),
  };
  const controller = new ServiceRequestsController(requests as never);

  it('restricts farm owner actions to the FARM_OWNER role', () => {
    expect(rolesOf('create')).toEqual([Role.FARM_OWNER]);
    expect(rolesOf('listMine')).toEqual([Role.FARM_OWNER]);
    expect(rolesOf('cancel')).toEqual([Role.FARM_OWNER]);
  });

  it('restricts provider actions to the SERVICE_PROVIDER role', () => {
    expect(rolesOf('listReceived')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('accept')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('reject')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('start')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('complete')).toEqual([Role.SERVICE_PROVIDER]);
  });

  it('restricts the admin list to admins', () => {
    expect(rolesOf('listAll')).toEqual([Role.ADMIN]);
  });

  it('leaves single reads open to any authenticated user', () => {
    expect(rolesOf('getOne')).toBeUndefined();
  });

  it('delegates to the service with the user id and route params', () => {
    const dto = { farmId: 'farm-1' };
    requests.create.mockReturnValue('created');
    requests.listMine.mockReturnValue('mine');
    requests.listReceived.mockReturnValue('received');
    requests.listAll.mockReturnValue('all');
    requests.getOne.mockReturnValue('one');
    requests.cancel.mockReturnValue('cancelled');
    requests.accept.mockReturnValue('accepted');
    requests.reject.mockReturnValue('rejected');
    requests.start.mockReturnValue('started');
    requests.complete.mockReturnValue('completed');

    const query = { page: 1, limit: 20 };

    expect(controller.create('owner-1', 'listing-1', dto as never)).toBe(
      'created',
    );
    expect(requests.create).toHaveBeenCalledWith('owner-1', 'listing-1', dto);

    expect(controller.listMine('owner-1', query)).toBe('mine');
    expect(requests.listMine).toHaveBeenCalledWith('owner-1', query);

    expect(controller.listReceived('provider-1', query)).toBe('received');
    expect(requests.listReceived).toHaveBeenCalledWith('provider-1', query);

    expect(controller.listAll(query)).toBe('all');
    expect(requests.listAll).toHaveBeenCalledWith(query);

    expect(controller.getOne('user-1', 'req-1')).toBe('one');
    expect(requests.getOne).toHaveBeenCalledWith('user-1', 'req-1');

    expect(controller.cancel('owner-1', 'req-1')).toBe('cancelled');
    expect(requests.cancel).toHaveBeenCalledWith('owner-1', 'req-1');

    expect(controller.accept('provider-1', 'req-1')).toBe('accepted');
    expect(requests.accept).toHaveBeenCalledWith('provider-1', 'req-1');

    expect(
      controller.reject('provider-1', 'req-1', { rejectionReason: 'No' }),
    ).toBe('rejected');
    expect(requests.reject).toHaveBeenCalledWith('provider-1', 'req-1', {
      rejectionReason: 'No',
    });

    expect(controller.start('provider-1', 'req-1')).toBe('started');
    expect(requests.start).toHaveBeenCalledWith('provider-1', 'req-1');

    expect(controller.complete('provider-1', 'req-1')).toBe('completed');
    expect(requests.complete).toHaveBeenCalledWith('provider-1', 'req-1');
  });
});
