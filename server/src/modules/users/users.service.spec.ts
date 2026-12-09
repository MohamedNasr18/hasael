import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../../generated/prisma/enums.js';
import { UsersService } from './users.service.js';
import { UserProfileService } from './services/user-profile.service.js';

describe('UsersService', () => {
  let service: UsersService;

  const profileMock = {
    getById: vi.fn(),
    update: vi.fn(),
  };

  const user = {
    id: 'user-1',
    fullName: 'Test User',
    email: 'test@example.com',
    roles: [
      {
        userId: 'user-1',
        role: Role.FARM_OWNER,
        assignedAt: new Date(),
      },
      {
        userId: 'user-1',
        role: Role.INVESTOR,
        assignedAt: new Date(),
      },
    ],
  };

  beforeEach(() => {
    vi.resetAllMocks();

    service = new UsersService(
      profileMock as unknown as UserProfileService,
    );
  });

  it('returns the user with the active role from the session', async () => {
    profileMock.getById.mockResolvedValueOnce({ ...user, activeRole: Role.INVESTOR });

    const result = await service.getMe(
      'user-1',
      Role.INVESTOR,
    );

    expect(profileMock.getById).toHaveBeenCalledWith('user-1', Role.INVESTOR);

    expect(result).toEqual({
      ...user,
      activeRole: Role.INVESTOR,
    });
  });

  it('preserves a null active role without selecting a default role', async () => {
    profileMock.getById.mockResolvedValueOnce({ ...user, activeRole: null });

    const result = await service.getMe('user-1', null);

    expect(profileMock.getById).toHaveBeenCalledWith('user-1', null);
    expect(result.activeRole).toBeNull();
    expect(result.roles).toEqual(user.roles);
  });

  it('delegates profile updates without changing their behavior', async () => {
    const dto = { fullName: 'Updated Name' };

    const updatedUser = {
      id: 'user-1',
      fullName: 'Updated Name',
    };

    profileMock.update.mockResolvedValue(updatedUser);

    await expect(
      service.updateMe('user-1', dto, Role.FARM_OWNER),
    ).resolves.toEqual(updatedUser);

    expect(profileMock.update).toHaveBeenCalledWith(
      'user-1',
      dto,
      Role.FARM_OWNER,
    );
  });
});