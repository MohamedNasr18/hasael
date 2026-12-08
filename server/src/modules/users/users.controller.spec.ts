import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../../generated/prisma/enums.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: UsersService;
  let getMe: ReturnType<typeof vi.fn>;
  let updateMe: ReturnType<typeof vi.fn>;

  const authenticatedUser = {
    userId: 'user-1',
    sessionId: 'session-1',
    activeRole: Role.FARM_OWNER,
  };

  beforeEach(() => {
    getMe = vi.fn();
    updateMe = vi.fn();
    usersService = {
      getMe,
      updateMe,
    } as unknown as UsersService;
    controller = new UsersController(usersService);
  });

  it('gets the current user using the authenticated user id and active role', () => {
    const user = {
      id: 'user-1',
      roles: [Role.FARM_OWNER],
      activeRole: Role.FARM_OWNER,
    };
    getMe.mockReturnValue(user);

    expect(controller.getMe(authenticatedUser)).toBe(user);
    expect(getMe).toHaveBeenCalledWith('user-1', Role.FARM_OWNER);
  });

  it('updates the current user using the authenticated user id and active role', () => {
    const dto = { fullName: 'Ali' } as UpdateUserDto;
    const user = {
      id: 'user-1',
      fullName: 'Ali',
      roles: [Role.FARM_OWNER],
      activeRole: Role.FARM_OWNER,
    };
    updateMe.mockReturnValue(user);

    expect(controller.updateMe(authenticatedUser, dto)).toBe(user);
    expect(updateMe).toHaveBeenCalledWith('user-1', dto, Role.FARM_OWNER);
  });
});
