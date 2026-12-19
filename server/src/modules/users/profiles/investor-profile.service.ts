import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  AgriculturalInterest,
  InvestmentExperience,
  Role,
} from '../../../generated/prisma/enums.js';
import { UpdateInvestorProfileDto } from '../dto/update-investor-profile.dto.js';
import { missingProfileFields } from './profile-completion.js';

const REQUIRED_FIELDS = [
  'investmentExperience',
  'agriculturalInterests',
  'investmentGoals',
] as const;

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

    return {
      ...profile,
      isCompleted:
        profile.isCompleted &&
        missingProfileFields(profile, REQUIRED_FIELDS).length === 0,
      initialized: true,
    };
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
      update: {
        ...data,
        ...(data.agriculturalInterests?.length === 0 && { isCompleted: false }),
      },
    });

    return { ...profile, initialized: true };
  }

  async getCompletion(userId: string) {
    const profile = await this.prisma.investorProfile.findUnique({
      where: { userId },
    });

    const missingFields = missingProfileFields(profile, REQUIRED_FIELDS);
    return {
      role: Role.INVESTOR,
      isCompleted: profile?.isCompleted === true && missingFields.length === 0,
      missingFields,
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

    const updated = await this.prisma.investorProfile
      .update({
        where: { userId, agriculturalInterests: { isEmpty: false } },
        data: { isCompleted: true },
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2025'
        ) {
          throw new BadRequestException(
            'Missing required fields: agriculturalInterests',
          );
        }
        throw error;
      });

    return { ...updated, initialized: true };
  }
}
