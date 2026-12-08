import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { UpdateInvestorProfileDto } from '../dto/update-investor-profile.dto.js';

/**
 * Manages the investor-specific profile of a user.
 *
 * Route authorization (the session must be acting as INVESTOR) lives in
 * `ProfilesController` via `@Roles(Role.INVESTOR)` + `RolesGuard`.
 *
 * Profiles are created lazily: reading an uninitialized profile returns an
 * empty default (with `initialized: false`) and the first PATCH creates the
 * row via upsert. This avoids empty profile rows for unused roles.
 */
@Injectable()
export class InvestorProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string) {
    const profile = await this.prisma.investorProfile.findUnique({
      where: { userId },
    });

    if (!profile) {
      return {
        id: null,
        userId,
        investmentExperience: null,
        bio: null,
        createdAt: null,
        updatedAt: null,
        initialized: false,
      };
    }

    return { ...profile, initialized: true };
  }

  async update(userId: string, dto: UpdateInvestorProfileDto) {
    const data: { investmentExperience?: string; bio?: string } = {};

    if (dto.investmentExperience !== undefined) {
      data.investmentExperience = dto.investmentExperience;
    }

    if (dto.bio !== undefined) {
      data.bio = dto.bio;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }

    const profile = await this.prisma.investorProfile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });

    return { ...profile, initialized: true };
  }
}
