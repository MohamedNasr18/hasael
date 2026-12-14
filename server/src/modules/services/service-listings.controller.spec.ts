import { describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { Role } from '../../generated/prisma/enums.js';
import { ServiceListingsController } from './service-listings.controller.js';

const rolesOf = (property: keyof ServiceListingsController) => {
  const handler = Object.getOwnPropertyDescriptor(
    ServiceListingsController.prototype,
    property,
  )?.value;

  return Reflect.getMetadata(ROLES_KEY, handler) as Role[] | undefined;
};

describe('ServiceListingsController', () => {
  const listings = {
    create: vi.fn(),
    findPublic: vi.fn(),
    findMine: vi.fn(),
    findPending: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    submit: vi.fn(),
    pause: vi.fn(),
    activate: vi.fn(),
    archive: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
  };
  const controller = new ServiceListingsController(listings as never);

  it('restricts provider actions to the SERVICE_PROVIDER role', () => {
    expect(rolesOf('create')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('findMine')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('update')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('submit')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('pause')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('activate')).toEqual([Role.SERVICE_PROVIDER]);
    expect(rolesOf('archive')).toEqual([Role.SERVICE_PROVIDER]);
  });

  it('restricts review actions to admins', () => {
    expect(rolesOf('findPending')).toEqual([Role.ADMIN]);
    expect(rolesOf('approve')).toEqual([Role.ADMIN]);
    expect(rolesOf('reject')).toEqual([Role.ADMIN]);
  });

  it('leaves reading open to any authenticated user', () => {
    expect(rolesOf('findPublic')).toBeUndefined();
    expect(rolesOf('findOne')).toBeUndefined();
  });

  it('delegates to the service with the user id and route params', () => {
    const dto = { title: 'Irrigation' };
    listings.create.mockReturnValue('created');
    listings.findPublic.mockReturnValue('public');
    listings.findMine.mockReturnValue('mine');
    listings.findPending.mockReturnValue('pending');
    listings.findOne.mockReturnValue('one');
    listings.update.mockReturnValue('updated');
    listings.submit.mockReturnValue('submitted');
    listings.pause.mockReturnValue('paused');
    listings.activate.mockReturnValue('activated');
    listings.archive.mockReturnValue('archived');
    listings.approve.mockReturnValue('approved');
    listings.reject.mockReturnValue('rejected');

    const query = { page: 1, limit: 20 };

    expect(controller.create('provider-1', dto as never)).toBe('created');
    expect(listings.create).toHaveBeenCalledWith('provider-1', dto);

    expect(controller.findPublic(query)).toBe('public');
    expect(listings.findPublic).toHaveBeenCalledWith(query);

    expect(controller.findMine('provider-1', query)).toBe('mine');
    expect(listings.findMine).toHaveBeenCalledWith('provider-1', query);

    expect(controller.findPending(query)).toBe('pending');
    expect(listings.findPending).toHaveBeenCalledWith(query);

    expect(controller.findOne('user-1', 'listing-1')).toBe('one');
    expect(listings.findOne).toHaveBeenCalledWith('user-1', 'listing-1');

    expect(controller.update('provider-1', 'listing-1', dto as never)).toBe(
      'updated',
    );
    expect(listings.update).toHaveBeenCalledWith('provider-1', 'listing-1', dto);

    expect(controller.submit('provider-1', 'listing-1')).toBe('submitted');
    expect(listings.submit).toHaveBeenCalledWith('provider-1', 'listing-1');

    expect(controller.pause('provider-1', 'listing-1')).toBe('paused');
    expect(listings.pause).toHaveBeenCalledWith('provider-1', 'listing-1');

    expect(controller.activate('provider-1', 'listing-1')).toBe('activated');
    expect(listings.activate).toHaveBeenCalledWith('provider-1', 'listing-1');

    expect(controller.archive('provider-1', 'listing-1')).toBe('archived');
    expect(listings.archive).toHaveBeenCalledWith('provider-1', 'listing-1');

    expect(controller.approve('admin-1', 'listing-1')).toBe('approved');
    expect(listings.approve).toHaveBeenCalledWith('admin-1', 'listing-1');

    expect(
      controller.reject('admin-1', 'listing-1', { rejectionReason: 'No' }),
    ).toBe('rejected');
    expect(listings.reject).toHaveBeenCalledWith('admin-1', 'listing-1', {
      rejectionReason: 'No',
    });
  });
});
