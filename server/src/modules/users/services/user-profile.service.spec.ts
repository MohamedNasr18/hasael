import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Role } from '../../../generated/prisma/enums.js';
import {
  SAFE_USER_SELECT,
  UserProfileService,
} from './user-profile.service.js';

describe('UserProfileService', () => {
  const prismaMock = {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  };

  let service: UserProfileService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new UserProfileService(prismaMock as any);
  });

  describe('getById', () => {
    it('returns the user and assigned roles using safe selections', async () => {
      const user = {
        id: '1',
        email: 'a@b.com',
        fullName: 'Ali Mohamed',
        roles: [
          {
            userId: '1',
            role: Role.FARM_OWNER,
            assignedAt: new Date('2026-12-01T00:00:00Z'),
          },
          {
            userId: '1',
            role: Role.INVESTOR,
            assignedAt: new Date('2026-12-02T00:00:00Z'),
          },
        ],
      };

      prismaMock.user.findUnique.mockResolvedValue(user);

      const result = await service.getById('1', Role.FARM_OWNER);

      expect(result).toEqual({ ...user, activeRole: Role.FARM_OWNER });

      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: { id: '1' },
        select: {
          ...SAFE_USER_SELECT,
          roles: {
            select: {
              userId: true,
              role: true,
              assignedAt: true,
            },
          },
        },
      });

      expect(result.roles).toHaveLength(2);
      expect(result).not.toHaveProperty('password');
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('returns a null active role when the session has none', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: '1',
        email: 'a@b.com',
        fullName: 'Ali Mohamed',
        roles: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(service.getById('1', null)).resolves.toMatchObject({
        roles: [],
        activeRole: null,
      });
    });

    it('throws NotFoundException when the user does not exist', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      await expect(service.getById('1', null)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('never selects the password field', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: '1',
        roles: [],
      });

      await service.getById('1', null);

      const query = prismaMock.user.findUnique.mock.calls[0][0];

      expect(query.select).not.toHaveProperty('password');
      expect(query.select).not.toHaveProperty('passwordHash');

      expect(SAFE_USER_SELECT).not.toHaveProperty('password');
      expect(SAFE_USER_SELECT).not.toHaveProperty('passwordHash');
    });

    it('returns an empty roles array when the user has no roles', async () => {
      const user = {
        id: '1',
        email: 'a@b.com',
        fullName: 'Ali Mohamed',
        roles: [],
      };

      prismaMock.user.findUnique.mockResolvedValue(user);

      const result = await service.getById('1', null);

      expect(result.roles).toEqual([]);
    });
  });

  describe('update', () => {
    it('updates with the correct id and data and returns roles', async () => {
      const user = {
        id: '1',
        email: 'a@b.com',
        fullName: 'Ali Mohamed',
        roles: [{ role: Role.INVESTOR }],
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prismaMock.user.update.mockResolvedValue(user);

      const res = await service.update(
        '1',
        { fullName: 'Ali Mohamed' },
        Role.INVESTOR,
      );

      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { fullName: 'Ali Mohamed' },
        select: SAFE_USER_SELECT,
      });
      expect(res.roles).toEqual([Role.INVESTOR]);
      expect(res.activeRole).toBe(Role.INVESTOR);
      expect(res).not.toHaveProperty('password');
      expect(res).not.toHaveProperty('passwordHash');
    });

    it('ignores undefined and unknown fields', async () => {
      prismaMock.user.update.mockResolvedValue({ id: '1', roles: [] });

      await service.update(
        '1',
        {
          fullName: 'Ali Mohamed',
          email: 'hack@x.com',
          password: 'x',
        } as any,
        null,
      );

      expect(prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { fullName: 'Ali Mohamed' },
        }),
      );
    });

    it('throws BadRequestException when there is nothing to update', async () => {
      await expect(service.update('1', {}, null)).rejects.toThrow(
        BadRequestException,
      );

      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('maps Prisma P2025 to NotFoundException', async () => {
      prismaMock.user.update.mockRejectedValue({
        code: 'P2025',
      });

      await expect(
        service.update('1', { fullName: 'A' }, null),
      ).rejects.toThrow(NotFoundException);
    });
  });
});