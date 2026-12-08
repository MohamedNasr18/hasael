import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { UpdateFarmOwnerProfileDto } from '../dto/update-farm-owner-profile.dto.js';

/**
 * Manages the farm-owner-specific profile of a user.
 *
 * Route authorization (the session must be acting as FARM_OWNER) lives in
 * `ProfilesController` via `@Roles(Role.FARM_OWNER)` + `RolesGuard`.
 *
 * Profiles are created lazily: reading an uninitialized profile returns an
 * empty default (with `initialized: false`) and the first PATCH creates the
 * row via upsert. This avoids empty profile rows for unused roles.
 */
@Injectable()
export class FarmOwnerProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string) {
    const profile = await this.prisma.farmOwnerProfile.findUnique({
      where: { userId },
    });

    if (!profile) {
      return {
        id: null,
        userId,
        agriculturalExperience: null,
        bio: null,
        createdAt: null,
        updatedAt: null,
        initialized: false,
      };
    }

    return { ...profile, initialized: true };
  }

  async update(userId: string, dto: UpdateFarmOwnerProfileDto) {
    const data: { agriculturalExperience?: string; bio?: string } = {};

    if (dto.agriculturalExperience !== undefined) {
      data.agriculturalExperience = dto.agriculturalExperience;
    }

    if (dto.bio !== undefined) {
      data.bio = dto.bio;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }

    const profile = await this.prisma.farmOwnerProfile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });

    return { ...profile, initialized: true };
  }
}
