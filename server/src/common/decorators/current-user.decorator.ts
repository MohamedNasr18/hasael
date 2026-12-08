import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Role } from '../../generated/prisma/enums.js';

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  activeRole: Role | null;
}

export const CurrentUser = createParamDecorator(
  (property: keyof AuthenticatedUser | undefined, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
    }>();
    const user = request.user;

    return property ? user?.[property] : user;
  },
);
