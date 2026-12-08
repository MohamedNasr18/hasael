import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfilesController } from './profiles.controller.js';

describe('ProfilesController', () => {
  const investorProfile = { get: vi.fn(), update: vi.fn() };
  const farmOwnerProfile = { get: vi.fn(), update: vi.fn() };
  const serviceProviderProfile = { get: vi.fn(), update: vi.fn() };
  let controller: ProfilesController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new ProfilesController(
      investorProfile as any,
      farmOwnerProfile as any,
      serviceProviderProfile as any,
    );
  });

  it('gets the investor profile using the authenticated user id', () => {
    const profile = { id: 'profile-1' };
    investorProfile.get.mockReturnValue(profile);

    expect(controller.getInvestorProfile('user-1')).toBe(profile);
    expect(investorProfile.get).toHaveBeenCalledWith('user-1');
  });

  it('updates the investor profile using the authenticated user id', () => {
    const dto = { bio: 'Updated' };
    investorProfile.update.mockReturnValue(dto);

    expect(controller.updateInvestorProfile('user-1', dto)).toBe(dto);
    expect(investorProfile.update).toHaveBeenCalledWith('user-1', dto);
  });

  it('gets the farm owner profile using the authenticated user id', () => {
    const profile = { id: 'profile-2' };
    farmOwnerProfile.get.mockReturnValue(profile);

    expect(controller.getFarmOwnerProfile('user-1')).toBe(profile);
    expect(farmOwnerProfile.get).toHaveBeenCalledWith('user-1');
  });

  it('updates the farm owner profile using the authenticated user id', () => {
    const dto = { bio: 'Updated' };
    farmOwnerProfile.update.mockReturnValue(dto);

    expect(controller.updateFarmOwnerProfile('user-1', dto)).toBe(dto);
    expect(farmOwnerProfile.update).toHaveBeenCalledWith('user-1', dto);
  });

  it('gets the service provider profile using the authenticated user id', () => {
    const profile = { id: 'profile-3' };
    serviceProviderProfile.get.mockReturnValue(profile);

    expect(controller.getServiceProviderProfile('user-1')).toBe(profile);
    expect(serviceProviderProfile.get).toHaveBeenCalledWith('user-1');
  });

  it('updates the service provider profile using the authenticated user id', () => {
    const dto = { description: 'Updated' };
    serviceProviderProfile.update.mockReturnValue(dto);

    expect(controller.updateServiceProviderProfile('user-1', dto)).toBe(dto);
    expect(serviceProviderProfile.update).toHaveBeenCalledWith('user-1', dto);
  });
});
