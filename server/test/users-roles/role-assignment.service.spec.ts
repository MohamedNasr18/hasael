import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';
import { RoleAssignmentService } from '../../src/modules/users/services/role-assignment.service.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { Role } from '../../src/generated/prisma/enums.js';

const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('Database error', {
        code,
        clientVersion: '7.10.1',
    });

describe('RoleAssignmentService', () => {
    let service: RoleAssignmentService;
    let prisma: any;
    let tx: any;
    beforeEach(() => {
        tx = {
            userRole: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), delete: vi.fn() },
            userSession: { updateMany: vi.fn() },
            investorProfile: { upsert: vi.fn() },
            farmOwnerProfile: { upsert: vi.fn() },
            serviceProviderProfile: { upsert: vi.fn() },
        };
        prisma = {
            $transaction: vi.fn((callback) => callback(tx)),
        };
        service = new RoleAssignmentService(prisma);
    });

    it('assignRole: throws Forbidden when role is ADMIN', async () => {
        await expect(service.assignRole('user-1', Role.ADMIN)).rejects.toThrow(
            ForbiddenException,
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('assignRole: throws Conflict when the role is already assigned', async () => {
        tx.userRole.create.mockRejectedValue(prismaError('P2002'));

        await expect(
            service.assignRole('user-1', Role.INVESTOR),
        ).rejects.toThrow(ConflictException);
        expect(tx.investorProfile.upsert).not.toHaveBeenCalled();
    });

    it('assignRole: throws NotFound when the user does not exist', async () => {
        tx.userRole.create.mockRejectedValue(prismaError('P2003'));

        await expect(
            service.assignRole('user-1', Role.INVESTOR),
        ).rejects.toThrow(NotFoundException);
    });

    it('assignRole: creates the role and its profile together', async () => {
        tx.userRole.create.mockResolvedValue({
            userId: 'user-1',
            role: Role.FARM_OWNER,
        });

        await service.assignRole('user-1', Role.FARM_OWNER);

        expect(tx.userRole.create).toHaveBeenCalledWith({
            data: { userId: 'user-1', role: Role.FARM_OWNER },
        });
        expect(tx.farmOwnerProfile.upsert).toHaveBeenCalledWith({
            where: { userId: 'user-1' },
            create: { userId: 'user-1' },
            update: {},
        });
    });

    it('assignRole: profile creation is idempotent (upsert, never create)', async () => {
        tx.userRole.create.mockResolvedValue({
            userId: 'user-1',
            role: Role.SERVICE_PROVIDER,
        });

        await service.assignRole('user-1', Role.SERVICE_PROVIDER);

        expect(tx.serviceProviderProfile.upsert).toHaveBeenCalledTimes(1);
        expect(tx.investorProfile.upsert).not.toHaveBeenCalled();
        expect(tx.farmOwnerProfile.upsert).not.toHaveBeenCalled();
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
