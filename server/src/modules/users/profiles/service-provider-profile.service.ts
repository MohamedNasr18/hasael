import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { UpdateServiceProviderProfileDto } from '../dto/update-service-provider-profile.dto.js';

/**
 * Manages the service-provider-specific profile of a user.
 *
 * Route authorization (the session must be acting as SERVICE_PROVIDER) lives in
 * `ProfilesController` via `@Roles(Role.SERVICE_PROVIDER)` + `RolesGuard`.
 *
 * Profiles are created lazily: reading an uninitialized profile returns an
 * empty default (with `initialized: false`) and the first PATCH creates the
 * row via upsert. This avoids empty profile rows for unused roles.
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
        businessName: null,
        description: null,
        createdAt: null,
        updatedAt: null,
        initialized: false,
      };
    }

    return { ...profile, initialized: true };
  }

  async update(userId: string, dto: UpdateServiceProviderProfileDto) {
    const data: { businessName?: string; description?: string } = {};

    if (dto.businessName !== undefined) {
      data.businessName = dto.businessName;
    }

    if (dto.description !== undefined) {
      data.description = dto.description;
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
}
