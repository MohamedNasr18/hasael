import { Injectable } from '@nestjs/common';
import { TokenService } from './token.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { Role, UserStatus } from '../../../generated/prisma/enums.js';

@Injectable()
export class SessionService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Creates a session and its first refresh token together.
   * - sessionExpiresAt: absolute lifetime of the login (e.g. 30 days, never extended)
   * - tokenExpiresAt: lifetime of this single refresh token (e.g. 7 days)
   */
  async createSession(data: {
    id: string;
    userId: string;
    refreshTokenHash: string;
    activeRole: Role | null;
    userAgent: string | null;
    ipAddress: string | null;
    sessionExpiresAt: Date;
    tokenExpiresAt: Date;
  }) {
    return this.prisma.$transaction((tx) =>
      this.createSessionWithClient(tx, data),
    );
  }

  /**
   * Same as `createSession`, but joins the caller's transaction so user,
   * role, profile and session can be created atomically.
   */
  async createSessionWithClient(
    client: Prisma.TransactionClient,
    data: {
      id: string;
      userId: string;
      refreshTokenHash: string;
      activeRole: Role | null;
      userAgent: string | null;
      ipAddress: string | null;
      sessionExpiresAt: Date;
      tokenExpiresAt: Date;
    },
  ) {
    const session = await client.userSession.create({
      data: {
        id: data.id,
        userId: data.userId,
        activeRole: data.activeRole,
        userAgent: data.userAgent,
        ipAddress: data.ipAddress,
        expiresAt: data.sessionExpiresAt,
      },
    });

    await client.refreshToken.create({
      data: {
        sessionId: session.id,
        tokenHash: data.refreshTokenHash,
        // a token can never outlive its session
        expiresAt: new Date(
          Math.min(
            data.tokenExpiresAt.getTime(),
            data.sessionExpiresAt.getTime(),
          ),
        ),
      },
    });

    return session;
  }

  async revokeSession(sessionId: string) {
    return this.prisma.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllUserSessions(userId: string) {
    return this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async findSessionByRefreshTokenHash(refreshTokenHash: string) {
    return this.prisma.refreshToken.findUnique({
      where: { tokenHash: refreshTokenHash },
      include: {
        session: {
          include: {
            user: {
              select: { status: true },
            },
          },
        },
      },
    });
  }

  /**
   * Returns the token + session only if the token is currently active:
   * not used, not expired, and its session is not revoked/expired.
   */
  async validateSession(refreshTokenHash: string) {
    const refreshToken =
      await this.findSessionByRefreshTokenHash(refreshTokenHash);

    if (!refreshToken) return null;

    const session = refreshToken.session;
    const now = new Date();

    if (refreshToken.usedAt !== null) return null;
    if (refreshToken.expiresAt <= now) return null;
    if (session.revokedAt !== null) return null;
    if (session.expiresAt <= now) return null;
    if (session.user.status !== UserStatus.ACTIVE) return null;
    return { refreshToken, session };
  }

  hashRefreshToken(token: string): string {
    return this.tokenService.hashRefreshToken(token);
  }

  async updateSessionRole(sessionId: string, activeRole: Role) {
    return this.prisma.userSession.update({
      where: { id: sessionId },
      data: { activeRole },
    });
  }

  async validateSessionById(sessionId: string, userId: string) {
    const session = await this.prisma.userSession.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          select: { status: true },
        },
      },
    });

    if (!session) return null;

    if (session.userId !== userId) return null;

    if (session.revokedAt !== null) return null;

    if (session.expiresAt <= new Date()) return null;

    if (session.user.status !== UserStatus.ACTIVE) return null;

    return session;
  }

  /**
   * Rotates a refresh token:
   *  1. claim the old token (usedAt = now) atomically
   *  2. create the new token
   *  3. link old -> new (replacedById) once the new row exists (FK-safe)
   *
   * Never throws inside the transaction for expected failures, it returns a
   * result instead, so the session revoke on reuse is committed.
   */
  async rotateRefreshToken(
    oldRefreshTokenHash: string,
    newRefreshTokenHash: string,
    expiresAt: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const oldToken = await tx.refreshToken.findUnique({
        where: { tokenHash: oldRefreshTokenHash },
        include: {
          session: {
            include: {
              user: {
                select: { status: true },
              },
            },
          },
        },
      });

      if (!oldToken) {
        return { success: false as const, reused: false };
      }

      const session = oldToken.session;
      const now = new Date();

      // Reuse of an already used token => revoke the whole session.
      if (oldToken.usedAt !== null) {
        await tx.userSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now },
        });
        return { success: false as const, reused: true };
      }

      // Normal expiry / revoked session: no revoke needed, just reject.
      if (
        oldToken.expiresAt <= now ||
        session.revokedAt !== null ||
        session.expiresAt <= now ||
        session.user.status !== UserStatus.ACTIVE
      ) {
        return { success: false as const, reused: false };
      }

      // 1) Atomically claim the old token (no replacedById yet).
      const claimed = await tx.refreshToken.updateMany({
        where: {
          id: oldToken.id,
          usedAt: null,
          expiresAt: { gt: now },
          session: {
            is: {
              revokedAt: null,
              expiresAt: { gt: now },
              user: {
                is: {
                  status: UserStatus.ACTIVE,
                },
              },
            },
          },
        },
        data: { usedAt: now },
      });

      if (claimed.count === 0) {
        // Someone else claimed it between our read and update
        // (concurrent refresh) => treat as reuse.
        const latest = await tx.refreshToken.findUnique({
          where: { id: oldToken.id },
        });

        if (latest?.usedAt) {
          await tx.userSession.updateMany({
            where: { id: session.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          return { success: false as const, reused: true };
        }

        return { success: false as const, reused: false };
      }

      // 2) Create the replacement token (never outlives the session).
      const newToken = await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: newRefreshTokenHash,
          expiresAt: new Date(
            Math.min(expiresAt.getTime(), session.expiresAt.getTime()),
          ),
        },
      });

      // 3) Link old -> new now that the new row exists.
      await tx.refreshToken.update({
        where: { id: oldToken.id },
        data: { replacedById: newToken.id },
      });

      return {
        success: true as const,
        reused: false,
        newToken,
        session,
      };
    });
  }

  /**
   * Cleanup for a cron job: removes expired sessions (tokens cascade)
   * and any leftover expired tokens.
   */
  async deleteExpired() {
    const now = new Date();

    await this.prisma.refreshToken.deleteMany({
      where: { expiresAt: { lt: now } },
    });

    return this.prisma.userSession.deleteMany({
      where: { expiresAt: { lt: now } },
    });
  }
}
