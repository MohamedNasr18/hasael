import { Injectable } from '@nestjs/common';
import { TokenService } from './token.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Role } from '../../../generated/prisma/enums.js';
import { randomUUID } from 'node:crypto';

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
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.userSession.create({
        data: {
          id: data.id,
          userId: data.userId,
          activeRole: data.activeRole,
          userAgent: data.userAgent,
          ipAddress: data.ipAddress,
          expiresAt: data.expiresAt,
        },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: data.refreshTokenHash,
          expiresAt: data.expiresAt,
        },
      });
      return session;
    });
  }

  async revokeSession(sessionId: string) {
    return this.prisma.userSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async findSessionByRefreshTokenHash(refreshTokenHash: string) {
    return this.prisma.refreshToken.findUnique({
      where: {
        tokenHash: refreshTokenHash,
      },
      include: {
        session: true,
      },
    });
  }

  async validateSession(refreshTokenHash: string) {
    const refreshToken =
      await this.findSessionByRefreshTokenHash(refreshTokenHash);

    if (!refreshToken) {
      return null;
    }
    const session = refreshToken.session;

    if (refreshToken.usedAt !== null) {
      return null;
    }

    if (refreshToken.expiresAt <= new Date()) {
      return null;
    }

    if (session.revokedAt !== null) {
      return null;
    }

    if (session.expiresAt <= new Date()) {
      return null;
    }

    return {
      refreshToken,
      session,
    };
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

  //this is the function that is resposible for checking the tokens after use

  async rotateRefreshToken(
    oldRefreshTokenHash: string,
    newRefreshTokenHash: string,
    expiresAt: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const oldToken = await tx.refreshToken.findUnique({
        where: {
          tokenHash: oldRefreshTokenHash,
        },
        include: {
          session: true,
        },
      });

      if (!oldToken) {
        return { success: false, reused: false };
      }

      const session = oldToken.session;
      const now = new Date();

      // Detect reuse of an already used token.
      if (oldToken.usedAt !== null) {
        await tx.userSession.updateMany({
          where: {
            id: session.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });

        return { success: false, reused: true };
      }

      // Check token and session expiration.
      if (
        oldToken.expiresAt <= now ||
        session.revokedAt !== null ||
        session.expiresAt <= now
      ) {
        return { success: false, reused: false };
      }

      const newTokenId = randomUUID();

      // Atomically mark the old token as used.
      const updated = await tx.refreshToken.updateMany({
        where: {
          id: oldToken.id,
          usedAt: null,
          expiresAt: {
            gt: now,
          },
          session: {
            is: {
              revokedAt: null,
              expiresAt: {
                gt: now,
              },
            },
          },
        },
        data: {
          usedAt: now,
          replacedById: newTokenId,
        },
      });

      if (updated.count === 0) {
        // Check again to detect a concurrent refresh request. => for multiple request in the same time
        const latestToken = await tx.refreshToken.findUnique({
          where: {
            id: oldToken.id,
          },
        });

        if (latestToken?.usedAt !== null && latestToken?.usedAt !== undefined) {
          await tx.userSession.updateMany({
            where: {
              id: session.id,
              revokedAt: null,
            },
            data: {
              revokedAt: new Date(),
            },
          });

          return { success: false, reused: true };
        }

        return { success: false, reused: false };
      }

      // Create the replacement token.
      const newToken = await tx.refreshToken.create({
        data: {
          id: newTokenId,
          sessionId: session.id,
          tokenHash: newRefreshTokenHash,
          expiresAt,
        },
      });

      return {
        success: true,
        reused: false,
        newToken,
        session,
      };
    });
  }
}
