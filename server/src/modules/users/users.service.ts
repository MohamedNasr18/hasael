import { Injectable } from '@nestjs/common';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserProfileService } from './services/user-profile.service.js';
import type { Role } from '../../generated/prisma/enums.js';

@Injectable()
export class UsersService {
  constructor(private readonly profile: UserProfileService) {}

  async getMe(userId: string, activeRole: Role | null) {
    const user = await this.profile.getById(userId);

    return {
      ...user,
      activeRole,
    };
  }

  updateMe(userId: string, dto: UpdateUserDto) {
    return this.profile.update(userId, dto);
  }
}