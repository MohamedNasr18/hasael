
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  SAFE_USER_SELECT,
  UserProfileService,
} from './user-profile.service.js';

describe('UserProfileService', () => {
  const prismaMock = {
    user: { findUnique: vi.fn(), update: vi.fn() },
  };
  let service: UserProfileService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new UserProfileService(prismaMock as any);
  });

  describe('getById', () => {
    it('returns the user using the safe select', async () => {
      const user = {
        id: '1',
        email: 'a@b.com',
        fullName: 'Ali Mohamed',
      };
      prismaMock.user.findUnique.mockResolvedValue(user);

      await expect(service.getById('1')).resolves.toEqual(user);
      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: { id: '1' },
        select: SAFE_USER_SELECT,
      });
    });

    it('throws NotFoundException when the user does not exist', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      await expect(service.getById('1')).rejects.toThrow(NotFoundException);
    });

    it('never selects the password field', () => {
      expect(Object.keys(SAFE_USER_SELECT)).not.toContain('password');
      expect(Object.keys(SAFE_USER_SELECT)).not.toContain('passwordHash');
    });
  });

  describe('update', () => {
    it('updates with the correct id and data', async () => {
      prismaMock.user.update.mockResolvedValue({
        id: '1',
        fullName: 'Ali Mohamed',
      });

      const res = await service.update('1', { fullName: 'Ali Mohamed' });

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
      prismaMock.user.update.mockRejectedValue({ code: 'P2025' });

      await expect(
        service.update('1', { fullName: 'A' }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
