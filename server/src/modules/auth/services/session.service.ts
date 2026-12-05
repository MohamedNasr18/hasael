import { Injectable } from '@nestjs/common';
import { TokenService } from './token.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Role } from '../../../generated/prisma/enums.js';

@Injectable()
export class SessionService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly prisma: PrismaService,
  ) {}
  async createSession(data: {
    id: string;
    userId: string;
    refreshTokenHash: string;
    activeRole: Role | null;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: Date;
  }) {
    return this.prisma.userSession.create({ data });
  }

  async revokeSession(refreshTokenHash: string) {
    return this.prisma.userSession.updateMany({
      where: {
        refreshTokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async findSessionByRefreshTokenHash(refreshTokenHash: string) {
    return this.prisma.userSession.findUnique({
      where: {
        refreshTokenHash: refreshTokenHash,
      },
    });
  }

  async validateSession(refreshTokenHash: string) {
    const session = await this.findSessionByRefreshTokenHash(refreshTokenHash);

    if (!session) {
      return null;
    }

    if (session.revokedAt !== null) {
      return null;
    }

    if (session.expiresAt <= new Date()) {
      return null;
    }

    return session;
  }
  hashRefreshToken(token: string): string {
    return this.tokenService.hashRefreshToken(token);
  }

  async updateSessionRole(sessionId: string, activeRole: Role) {
    return this.prisma.userSession.update({
      where: {
        id: sessionId,
      },
      data: {
        activeRole,
      },
    });
  }

  async revokeAllUserSessions(userId: string) {
    return this.prisma.userSession.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async validateSessionById(sessionId: string, userId: string) {
    const session = await this.prisma.userSession.findUnique({
      where: {
        id: sessionId,
      },
    });

    if (!session) {
      return null;
    }

    if (session.userId !== userId || session.revokedAt !== null) {
      return null;
    }

    if (session.expiresAt <= new Date()) {
      return null;
    }

    return session;
  }

  async updateRefreshToken(
    sessionId: string,
    oldRefreshTokenHash: string,
    newRefreshTokenHash: string,
    expiresAt: Date,
  ) {
    return this.prisma.userSession.updateMany({
      where: {
        id: sessionId,
        refreshTokenHash: oldRefreshTokenHash,
        revokedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
      data: {
        refreshTokenHash: newRefreshTokenHash,
        expiresAt,
      },
    });
  }
}
