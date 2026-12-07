import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  SAFE_USER_SELECT,
  UserProfileService,
} from './user-profile.service.js';
import { Role } from '../../../generated/prisma/enums.js';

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

      const result = await service.getById('1');

      expect(result).toEqual(user);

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

    it('throws NotFoundException when the user does not exist', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);

      await expect(service.getById('1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('never selects the password field', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: '1',
        roles: [],
      });

      await service.getById('1');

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

      const result = await service.getById('1');

      expect(result.roles).toEqual([]);
    });
  });

  describe('update', () => {
    it('updates with the correct id and data', async () => {
      prismaMock.user.update.mockResolvedValue({
        id: '1',
        fullName: 'Ali Mohamed',
      });

      const res = await service.update('1', {
        fullName: 'Ali Mohamed',
      });

      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: { fullName: 'Ali Mohamed' },
        select: SAFE_USER_SELECT,
      });

      expect(res).not.toHaveProperty('password');
      expect(res).not.toHaveProperty('passwordHash');
    });

    it('ignores undefined and unknown fields', async () => {
      prismaMock.user.update.mockResolvedValue({ id: '1' });

      await service.update('1', {
        fullName: 'Ali Mohamed',
        email: 'hack@x.com',
        password: 'x',
      } as any);

      expect(prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { fullName: 'Ali Mohamed' },
        }),
      );
    });

    it('throws BadRequestException when there is nothing to update', async () => {
      await expect(service.update('1', {})).rejects.toThrow(
        BadRequestException,
      );

      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('maps Prisma P2025 to NotFoundException', async () => {
      prismaMock.user.update.mockRejectedValue({
        code: 'P2025',
      });

      await expect(
        service.update('1', { fullName: 'A' }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});