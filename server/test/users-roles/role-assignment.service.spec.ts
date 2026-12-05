import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';
import { RoleAssignmentService } from '../../src/modules/users/services/role-assignment.service.js';
import { Role } from '../../src/generated/prisma/enums.js';

describe('RoleAssignmentService', () => {
    let service: RoleAssignmentService;
    let prisma: any;
    let tx: any;
    beforeEach(() => {
        tx = {
            userRole: { findUnique: vi.fn(), count: vi.fn(), delete: vi.fn() },
            userSession: { updateMany: vi.fn() },
        };
        prisma = {
            userRole: { findUnique: vi.fn(), create: vi.fn() },
            $transaction: vi.fn((callback) => callback(tx)),
        };
        service = new RoleAssignmentService(prisma);
    });
    it('assignRole: throws Forbidden when role is ADMIN', async () => {
        await expect(service.assignRole('user-1', Role.ADMIN)).rejects.toThrow(
            ForbiddenException,
        );
    });
    it('assignRole: throws Conflict when role already exists', async () => {
        prisma.userRole.findUnique.mockResolvedValue({
            userId: 'user-1',
            role: Role.INVESTOR,
        });
        await expect(service.assignRole('user-1', Role.INVESTOR)).rejects.toThrow(
            ConflictException,
        );
    });
    it('assignRole: creates the role when everything is valid', async () => {
        prisma.userRole.findUnique.mockResolvedValue(null);
        await service.assignRole('user-1', Role.FARM_OWNER);
        expect(prisma.userRole.create).toHaveBeenCalledWith({
            data: { userId: 'user-1', role: Role.FARM_OWNER },
        });
    });
    it('removeRole: throws NotFound when user does not have the role', async () => {
        tx.userRole.findUnique.mockResolvedValue(null);
        await expect(
            service.removeRole('user-1', Role.FARM_OWNER),
        ).rejects.toThrow(NotFoundException);
    });
    it('removeRole: throws BadRequest when it is the last role', async () => {
        tx.userRole.findUnique.mockResolvedValue({
            userId: 'user-1',
            role: Role.INVESTOR,
        });
        tx.userRole.count.mockResolvedValue(1);
        await expect(
            service.removeRole('user-1', Role.INVESTOR),
        ).rejects.toThrow(BadRequestException);
    });
    it('removeRole: deletes the role and clears activeRole', async () => {
        tx.userRole.findUnique.mockResolvedValue({
            userId: 'user-1',
            role: Role.FARM_OWNER,
        });
        tx.userRole.count.mockResolvedValue(2);
        await service.removeRole('user-1', Role.FARM_OWNER);
        expect(tx.userRole.delete).toHaveBeenCalled();
        expect(tx.userSession.updateMany).toHaveBeenCalledWith({
            where: { userId: 'user-1', activeRole: Role.FARM_OWNER },
            data: { activeRole: null },
        });
    });
});