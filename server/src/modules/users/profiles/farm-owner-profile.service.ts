import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  AgriculturalExpertise,
  Role,
} from '../../../generated/prisma/enums.js';
import { UpdateFarmOwnerProfileDto } from '../dto/update-farm-owner-profile.dto.js';
import { missingProfileFields } from './profile-completion.js';

const REQUIRED_FIELDS = [
  'yearsOfExperience',
  'agriculturalExpertise',
  'professionalBackground',
] as const;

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
        bio: null,
        country: null,
        city: null,
        yearsOfExperience: null,
        agriculturalExpertise: [],
        professionalBackground: null,
        isCompleted: false,
        createdAt: null,
        updatedAt: null,
        initialized: false,
      };
    }

    return { ...profile, initialized: true };
  }

  async update(userId: string, dto: UpdateFarmOwnerProfileDto) {
    const data: {
      bio?: string;
      country?: string;
      city?: string;
      yearsOfExperience?: number;
      agriculturalExpertise?: AgriculturalExpertise[];
      professionalBackground?: string;
    } = {};

    if (dto.bio !== undefined) data.bio = dto.bio;
    if (dto.country !== undefined) data.country = dto.country;
    if (dto.city !== undefined) data.city = dto.city;
    if (dto.yearsOfExperience !== undefined) {
      data.yearsOfExperience = dto.yearsOfExperience;
    }
    if (dto.agriculturalExpertise !== undefined) {
      data.agriculturalExpertise = dto.agriculturalExpertise;
    }
    if (dto.professionalBackground !== undefined) {
      data.professionalBackground = dto.professionalBackground;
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

  async getCompletion(userId: string) {
    const profile = await this.prisma.farmOwnerProfile.findUnique({
      where: { userId },
    });

    return {
      role: Role.FARM_OWNER,
      isCompleted: profile?.isCompleted ?? false,
      missingFields: missingProfileFields(profile, REQUIRED_FIELDS),
    };
  }

  async complete(userId: string) {
    const profile = await this.prisma.farmOwnerProfile.findUnique({
      where: { userId },
    });
    const missingFields = missingProfileFields(profile, REQUIRED_FIELDS);

    if (missingFields.length > 0) {
      throw new BadRequestException(
        `Missing required fields: ${missingFields.join(', ')}`,
      );
    }

    const updated = await this.prisma.farmOwnerProfile.update({
      where: { userId },
      data: { isCompleted: true },
    });

    return { ...updated, initialized: true };
  }
}
