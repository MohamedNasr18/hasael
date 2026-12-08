import { Injectable } from '@nestjs/common';
import type { Role } from '../../generated/prisma/enums.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserProfileService } from './services/user-profile.service.js';

@Injectable()
export class UsersService {
  constructor(private readonly profile: UserProfileService) {}

  getMe(userId: string, activeRole: Role | null) {
    return this.profile.getById(userId, activeRole);
  }

  updateMe(userId: string, dto: UpdateUserDto, activeRole: Role | null) {
    return this.profile.update(userId, dto, activeRole);
  }
}
