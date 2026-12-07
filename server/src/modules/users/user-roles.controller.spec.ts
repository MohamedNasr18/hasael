import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../../generated/prisma/enums.js';
import { RoleAssignmentService } from './services/role-assignment.service.js';
import { UserRolesService } from './services/user-roles.service.js';
import { UserRolesController } from './user-roles.controller.js';

describe('UserRolesController', () => {
  let controller: UserRolesController;
  let userRolesService: UserRolesService;
  let roleAssignmentService: RoleAssignmentService;

  beforeEach(() => {
    userRolesService = {
      getUserRoles: vi.fn(),
    } as unknown as UserRolesService;
    roleAssignmentService = {
      assignRole: vi.fn(),
      removeRole: vi.fn(),
    } as unknown as RoleAssignmentService;

    controller = new UserRolesController(
      userRolesService,
      roleAssignmentService,
    );
  });

  it('returns a success message and the roles for the current user', async () => {
    vi.mocked(userRolesService.getUserRoles).mockResolvedValue([
      Role.INVESTOR,
      Role.FARM_OWNER,
    ]);

    await expect(
      controller.getMyRoles({ user: { userId: 'user-1' } }),
    ).resolves.toEqual({
      message: 'Roles retrieved successfully',
      roles: [Role.INVESTOR, Role.FARM_OWNER],
    });
    expect(userRolesService.getUserRoles).toHaveBeenCalledWith('user-1');
  });

  it('returns a success message and the assigned role', async () => {
    vi.mocked(roleAssignmentService.assignRole).mockResolvedValue({
      role: Role.FARM_OWNER,
    } as never);

    await expect(
      controller.assignRole(
        { user: { userId: 'user-1' } },
        { role: Role.FARM_OWNER },
      ),
    ).resolves.toEqual({
      message: 'Role assigned successfully',
      role: Role.FARM_OWNER,
    });
    expect(roleAssignmentService.assignRole).toHaveBeenCalledWith(
      'user-1',
      Role.FARM_OWNER,
    );
  });

  it('returns a success message after removing the role', async () => {
    vi.mocked(roleAssignmentService.removeRole).mockResolvedValue(undefined);

    await expect(
      controller.removeRole(
        { user: { userId: 'user-1' } },
        { role: Role.FARM_OWNER },
      ),
    ).resolves.toEqual({
      message: 'Role removed successfully',
      role: Role.FARM_OWNER,
    });
    expect(roleAssignmentService.removeRole).toHaveBeenCalledWith(
      'user-1',
      Role.FARM_OWNER,
    );
  });
});
