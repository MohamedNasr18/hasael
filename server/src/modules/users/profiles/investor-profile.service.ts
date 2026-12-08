import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  AgriculturalInterest,
  InvestmentExperience,
  Role,
} from '../../../generated/prisma/enums.js';
import { UpdateInvestorProfileDto } from '../dto/update-investor-profile.dto.js';
import { missingProfileFields } from './profile-completion.js';

/** Required before the investor profile can be marked complete. */
const REQUIRED_FIELDS = [
  'investmentExperience',
  'agriculturalInterests',
  'investmentGoals',
] as const;

/**
 * Manages the investor-specific profile of a user.
 *
 * Route authorization (the INVESTOR role must be assigned) lives in
 * `ProfilesController` via `@Roles(Role.INVESTOR)` + `RolesGuard`.
 *
 * Profiles are provisioned at registration/role assignment. Reading a profile
 * that is still missing (e.g. data created before this feature) returns an
 * empty default marked `initialized: false` instead of a 404.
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
        bio: null,
        country: null,
        city: null,
        investmentExperience: null,
        agriculturalInterests: [],
        investmentGoals: null,
        isCompleted: false,
        createdAt: null,
        updatedAt: null,
        initialized: false,
      };
    }

    return { ...profile, initialized: true };
  }

  async update(userId: string, dto: UpdateInvestorProfileDto) {
    const data: {
      bio?: string;
      country?: string;
      city?: string;
      investmentExperience?: InvestmentExperience;
      agriculturalInterests?: AgriculturalInterest[];
      investmentGoals?: string;
    } = {};

    if (dto.bio !== undefined) data.bio = dto.bio;
    if (dto.country !== undefined) data.country = dto.country;
    if (dto.city !== undefined) data.city = dto.city;
    if (dto.investmentExperience !== undefined) {
      data.investmentExperience = dto.investmentExperience;
    }
    if (dto.agriculturalInterests !== undefined) {
      data.agriculturalInterests = dto.agriculturalInterests;
    }
    if (dto.investmentGoals !== undefined) {
      data.investmentGoals = dto.investmentGoals;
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

  async getCompletion(userId: string) {
    const profile = await this.prisma.investorProfile.findUnique({
      where: { userId },
    });

    return {
      role: Role.INVESTOR,
      isCompleted: profile?.isCompleted ?? false,
      missingFields: missingProfileFields(profile, REQUIRED_FIELDS),
    };
  }

  async complete(userId: string) {
    const profile = await this.prisma.investorProfile.findUnique({
      where: { userId },
    });
    const missingFields = missingProfileFields(profile, REQUIRED_FIELDS);

    if (missingFields.length > 0) {
      throw new BadRequestException(
        `Missing required fields: ${missingFields.join(', ')}`,
      );
    }

    const updated = await this.prisma.investorProfile.update({
      where: { userId },
      data: { isCompleted: true },
    });

    return { ...updated, initialized: true };
  }
}
