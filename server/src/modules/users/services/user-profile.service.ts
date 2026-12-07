import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { UpdateUserDto } from '../dto/update-user.dto.js';

// Only these fields are ever returned to clients.
// `password` is intentionally NOT selected.
export const SAFE_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UserProfileService {
  private readonly logger = new Logger(UserProfileService.name);

  constructor(private readonly prisma: PrismaService) {}

 async getById(userId: string) {
  const user = await this.prisma.user.findUnique({
    where: { id: userId },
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

  if (!user) throw new NotFoundException('User not found');

  return user;
}

  async update(userId: string, dto: UpdateUserDto) {
  const data: { fullName?: string } = {};

  if (dto.fullName !== undefined) {
    data.fullName = dto.fullName;
  }

  if (Object.keys(data).length === 0) {
    throw new BadRequestException('No valid fields provided to update');
  }

  try {
    return await this.prisma.user.update({
      where: { id: userId },
      data,
      select: SAFE_USER_SELECT,
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2025') {
      throw new NotFoundException('User not found');
    }

    this.logger.error('Failed to update user', e as Error);
    throw new InternalServerErrorException('Could not update user');
  }
}
}
