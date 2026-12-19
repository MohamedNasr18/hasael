import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { Role, ServiceExpertise } from '../../../generated/prisma/enums.js';
import { UpdateServiceProviderProfileDto } from '../dto/update-service-provider-profile.dto.js';
import { missingProfileFields } from './profile-completion.js';

const REQUIRED_FIELDS = [
  'yearsOfExperience',
  'areasOfExpertise',
  'professionalBackground',
  'businessName',
] as const;

@Injectable()
export class ServiceProviderProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string) {
    const profile = await this.prisma.serviceProviderProfile.findUnique({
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
        areasOfExpertise: [],
        professionalBackground: null,
        businessName: null,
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

  async update(userId: string, dto: UpdateServiceProviderProfileDto) {
    const data: {
      bio?: string;
      country?: string;
      city?: string;
      yearsOfExperience?: number;
      areasOfExpertise?: ServiceExpertise[];
      professionalBackground?: string;
      businessName?: string;
    } = {};

    if (dto.bio !== undefined) data.bio = dto.bio;
    if (dto.country !== undefined) data.country = dto.country;
    if (dto.city !== undefined) data.city = dto.city;
    if (dto.yearsOfExperience !== undefined) {
      data.yearsOfExperience = dto.yearsOfExperience;
    }
    if (dto.areasOfExpertise !== undefined) {
      data.areasOfExpertise = dto.areasOfExpertise;
    }
    if (dto.professionalBackground !== undefined) {
      data.professionalBackground = dto.professionalBackground;
    }
    if (dto.businessName !== undefined) {
      data.businessName = dto.businessName;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('No valid fields provided to update');
    }

    const profile = await this.prisma.serviceProviderProfile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: {
        ...data,
        ...(data.areasOfExpertise?.length === 0 && { isCompleted: false }),
      },
    });

    return { ...profile, initialized: true };
  }

  async getCompletion(userId: string) {
    const profile = await this.prisma.serviceProviderProfile.findUnique({
      where: { userId },
    });

    const missingFields = missingProfileFields(profile, REQUIRED_FIELDS);
    return {
      role: Role.SERVICE_PROVIDER,
      isCompleted: profile?.isCompleted === true && missingFields.length === 0,
      missingFields,
    };
  }

  async complete(userId: string) {
    const profile = await this.prisma.serviceProviderProfile.findUnique({
      where: { userId },
    });
    const missingFields = missingProfileFields(profile, REQUIRED_FIELDS);

    if (missingFields.length > 0) {
      throw new BadRequestException(
        `Missing required fields: ${missingFields.join(', ')}`,
      );
    }

    const updated = await this.prisma.serviceProviderProfile
      .update({
        where: { userId, areasOfExpertise: { isEmpty: false } },
        data: { isCompleted: true },
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2025'
        ) {
          throw new BadRequestException(
            'Missing required fields: areasOfExpertise',
          );
        }
        throw error;
      });

    return { ...updated, initialized: true };
  }
}
