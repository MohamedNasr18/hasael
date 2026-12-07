import { Injectable } from '@nestjs/common';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserProfileService } from './services/user-profile.service.js';

@Injectable()
export class UsersService {
  constructor(private readonly profile: UserProfileService) {}

  getMe(userId: string) {
    return this.profile.getById(userId);
  }

  updateMe(userId: string, dto: UpdateUserDto) {
    return this.profile.update(userId, dto);
  }
}
