import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { Role, ServiceExpertise } from '../../../generated/prisma/enums.js';
import { UpdateServiceProviderProfileDto } from '../dto/update-service-provider-profile.dto.js';
import { missingProfileFields } from './profile-completion.js';

/** Required before the service provider profile can be marked complete. */
const REQUIRED_FIELDS = [
  'yearsOfExperience',
  'areasOfExpertise',
  'professionalBackground',
  'businessName',
] as const;

/**
 * Manages the service-provider-specific profile of a user.
 *
 * Route authorization (the SERVICE_PROVIDER role must be assigned) lives in
 * `ProfilesController` via `@Roles(Role.SERVICE_PROVIDER)` + `RolesGuard`.
 *
 * Profiles are provisioned at registration/role assignment. Reading a profile
 * that is still missing (e.g. data created before this feature) returns an
 * empty default marked `initialized: false` instead of a 404.
 */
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

    return { ...profile, initialized: true };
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
      update: data,
    });

    return { ...profile, initialized: true };
  }

  async getCompletion(userId: string) {
    const profile = await this.prisma.serviceProviderProfile.findUnique({
      where: { userId },
    });

    return {
      role: Role.SERVICE_PROVIDER,
      isCompleted: profile?.isCompleted ?? false,
      missingFields: missingProfileFields(profile, REQUIRED_FIELDS),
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

    const updated = await this.prisma.serviceProviderProfile.update({
      where: { userId },
      data: { isCompleted: true },
    });

    return { ...updated, initialized: true };
  }
}
