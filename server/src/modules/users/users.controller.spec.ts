import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: UsersService;
  let getMe: ReturnType<typeof vi.fn>;
  let updateMe: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    getMe = vi.fn();
    updateMe = vi.fn();
    usersService = {
      getMe,
      updateMe,
    } as unknown as UsersService;
    controller = new UsersController(usersService);
  });

  it('gets the current user using the authenticated user id', () => {
    const request = { user: { userId: 'user-1' } };
    const user = { id: 'user-1' };
    getMe.mockReturnValue(user);

    expect(controller.getMe(request)).toBe(user);
    expect(getMe).toHaveBeenCalledWith('user-1');
  });

  it('updates the current user using the authenticated user id', () => {
    const request = { user: { userId: 'user-1' } };
    const dto = { firstName: 'Ali' } as UpdateUserDto;
    const user = { id: 'user-1', firstName: 'Ali' };
    updateMe.mockReturnValue(user);

    expect(controller.updateMe(request, dto)).toBe(user);
    expect(updateMe).toHaveBeenCalledWith('user-1', dto);
  });
});
