import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Role } from '../../../generated/prisma/enums.js';
import { SessionService } from '../services/session.service.js';
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly sessionService: SessionService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (request) => request?.cookies?.accessToken ?? null,
      ]),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: {
    sub: string;
    sessionId: string;
    activeRole: Role | null;
  }) {
    const session = await this.sessionService.validateSessionById(
      payload.sessionId,
      payload.sub,
    );

    if (!session) {
      throw new UnauthorizedException('Session is invalid or expired');
    }

    return {
      userId: payload.sub,
      sessionId: payload.sessionId,
      activeRole: session.activeRole,
    };
  }
}
