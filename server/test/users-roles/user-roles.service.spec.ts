import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UserRolesService } from '../../src/modules/users/services/user-roles.service.js';
import { Role } from '../../src/generated/prisma/enums.js';

describe('UserRolesService', () => {
    let service: UserRolesService;
    let prisma: any;
    beforeEach(() => {
        prisma = {
            userRole: {
                findMany: vi.fn(),
                findUnique: vi.fn(),
                findFirst: vi.fn(),
            },
        };
        service = new UserRolesService(prisma);
    });
    it('getUserRole: returns the roles of the user', async () => {
        prisma.userRole.findMany.mockResolvedValue([
            { userId: 'user-1', role: Role.INVESTOR },
            { userId: 'user-1', role: Role.FARM_OWNER },
        ]);
        const result = await service.getUserRoles('user-1');
        expect(result).toEqual([Role.INVESTOR, Role.FARM_OWNER]);
    });
    it('hasRole: returns true when the user has the role', async () => {
        prisma.userRole.findUnique.mockResolvedValue({
            userId: 'user-1',
            role: Role.INVESTOR,
        });
        const result = await service.hasRole('user-1', Role.INVESTOR);
        expect(result).toBe(true);
    });
    it('hasRole: returns false when the user does not have the role', async () => {
        prisma.userRole.findUnique.mockResolvedValue(null);
        const result = await service.hasRole('user-1', Role.INVESTOR);
        expect(result).toBe(false);
    });
    it('hasAnyRole: returns true when at least one role is assigned', async () => {
        prisma.userRole.findFirst.mockResolvedValue({ userId: 'user-1' });
        const result = await service.hasAnyRole('user-1', [
            Role.INVESTOR,
            Role.FARM_OWNER,
        ]);
        expect(result).toBe(true);
        expect(prisma.userRole.findFirst).toHaveBeenCalledWith({
            where: {
                userId: 'user-1',
                role: { in: [Role.INVESTOR, Role.FARM_OWNER] },
            },
            select: { userId: true },
        });
    });
    it('hasAnyRole: returns false when no role is assigned', async () => {
        prisma.userRole.findFirst.mockResolvedValue(null);
        const result = await service.hasAnyRole('user-1', [Role.INVESTOR]);
        expect(result).toBe(false);
    });
    it('hasAnyRole: returns false for an empty role list without querying', async () => {
        const result = await service.hasAnyRole('user-1', []);
        expect(result).toBe(false);
        expect(prisma.userRole.findFirst).not.toHaveBeenCalled();
    });
});