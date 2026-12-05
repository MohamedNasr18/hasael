import { Module } from '@nestjs/common';
import { PasswordService } from './services/password.service.js';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { TokenService } from './services/token.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { SessionService } from './services/session.service.js';
@Module({
  imports: [
    ConfigModule,
    JwtModule.register({}),
    PassportModule.register({ defaultStrategy: 'jwt' }),
  ],
  providers: [
    PasswordService,
    TokenService,
    JwtStrategy,
    AuthService,
    SessionService,
  ],
  exports: [PasswordService, TokenService, PassportModule],
  controllers: [AuthController],
})
export class AuthModule {}
