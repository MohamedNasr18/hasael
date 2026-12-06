import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly configService: ConfigService,
  ) {}
  async generateAccessToken(payload: {
    sub: string;
    sessionId: string;
    activeRole: string | null;
  }) {
    return this.jwt.signAsync(
      { ...payload, jti: randomUUID() },
      {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.configService.getOrThrow<string>(
          'JWT_ACCESS_EXPIRES_IN',
        ) as `${number}${'s' | 'm' | 'h' | 'd'}`,
      },
    );
  }

  async generateRefreshToken(payload: { sub: string; sessionId: string }) {
    return this.jwt.signAsync(
      {
        sub: payload.sub,
        sessionId: payload.sessionId,
        jti: randomUUID(),
      },
      {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: '7d',
      },
    );
  }

  async verifyAccessToken(token: string) {
    return this.jwt.verifyAsync(token, {
      secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }
  async verifyRefreshToken(token: string) {
    return this.jwt.verifyAsync(token, {
      secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
    });
  }

  hashRefreshToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
