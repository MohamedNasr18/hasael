import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';

import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { PasswordResetService } from './services/password-reset.service.js';

describe('AuthController', () => {
  let authController: AuthController;
  let authService: AuthService;
  let passwordResetService: PasswordResetService;

  beforeEach(() => {
    authService = {
      register: vi.fn(),
      login: vi.fn(),
      googleLogin: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
      switchRole: vi.fn(),
      changePassword: vi.fn(),
    } as unknown as AuthService;

    passwordResetService = {
      forgotPassword: vi.fn(),
      resetPassword: vi.fn(),
    } as unknown as PasswordResetService;

    const configService = {
      get: vi.fn((key: string) => {
        if (key === 'JWT_ACCESS_EXPIRES_IN') return '15m';
        if (key === 'NODE_ENV') return 'test';
        return undefined;
      }),
    } as unknown as ConfigService;

    authController = new AuthController(
      authService,
      passwordResetService,
      configService,
    );
  });

  describe('register', () => {
    it('registers, sets auth cookies and returns the user', async () => {
      const dto = {
        fullName: 'Test User',
        email: 'test@example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        role: 'FARM_OWNER',
      };
      const response = { cookie: vi.fn() };
      const assignedAt = new Date('2026-12-01T00:00:00Z');

      vi.mocked(authService.register).mockResolvedValue({
        message: 'User registered successfully',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        user: {
          id: 'user-1',
          fullName: 'Test User',
          email: 'test@example.com',
          roles: [{ userId: 'user-1', role: 'FARM_OWNER', assignedAt }],
          activeRole: 'FARM_OWNER',
        },
      } as never);

      const result = await authController.register(
        dto as never,
        response as never,
      );

      expect(authService.register).toHaveBeenCalledWith(dto);
      expect(response.cookie).toHaveBeenCalledWith(
        'accessToken',
        'access-token',
        { httpOnly: true, secure: false, sameSite: 'strict', path: '/', maxAge: 900_000 },
      );
      expect(response.cookie).toHaveBeenCalledWith(
        'refreshToken',
        'refresh-token',
        { httpOnly: true, secure: false, sameSite: 'strict', path: '/', maxAge: 604_800_000 },
      );
      expect(result).toEqual({
        message: 'User registered successfully',
        user: {
          id: 'user-1',
          fullName: 'Test User',
          email: 'test@example.com',
          roles: [{ userId: 'user-1', role: 'FARM_OWNER', assignedAt }],
          activeRole: 'FARM_OWNER',
        },
      });
      expect(JSON.parse(JSON.stringify(result)).user.roles[0].assignedAt).toBe(
        '2026-12-01T00:00:00.000Z',
      );
    });
  });

  describe('login', () => {
    it('should call authService.login and set cookies', async () => {
      const dto = {
        email: 'test@example.com',
        password: 'Password123!',
      };

      const response = {
        cookie: vi.fn(),
      };

      vi.mocked(authService.login).mockResolvedValue({
        message: 'Login successful',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        user: {
          id: 'user-1',
          fullName: 'Test User',
          email: 'test@example.com',
          roles: [],
          activeRole: 'FARM_OWNER',
        },
      } as never);

      const result = await authController.login(
        dto as never,
        response as never,
      );

      expect(authService.login).toHaveBeenCalledWith(dto);
      expect(response.cookie).toHaveBeenCalledTimes(2);

      expect(response.cookie).toHaveBeenCalledWith(
        'accessToken',
        'access-token',
        expect.objectContaining({
          httpOnly: true,
          secure: false,
          sameSite: 'strict',
          maxAge: 15 * 60 * 1_000,
        }),
      );

      expect(response.cookie).toHaveBeenCalledWith(
        'refreshToken',
        'refresh-token',
        expect.objectContaining({
          httpOnly: true,
          secure: false,
          sameSite: 'strict',
          maxAge: 7 * 24 * 60 * 60 * 1_000,
        }),
      );

      expect(result).toEqual({
        message: 'Login successful',
        user: {
          id: 'user-1',
          fullName: 'Test User',
          email: 'test@example.com',
          roles: [],
          activeRole: 'FARM_OWNER',
        },
      });
    });
  });

  describe('googleLogin', () => {
    it('should return the user and set auth cookies', async () => {
      const dto = { idToken: 'google-id-token' };
      const response = {
        cookie: vi.fn(),
      };

      vi.mocked(authService.googleLogin).mockResolvedValue({
        message: 'Google login successful',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        user: {
          id: 'user-1',
          fullName: 'Google User',
          email: 'google@example.com',
          roles: [],
          activeRole: 'FARM_OWNER',
        },
      } as never);

      const result = await authController.googleLogin(
        dto as never,
        response as never,
      );

      expect(authService.googleLogin).toHaveBeenCalledWith(dto);
      expect(response.cookie).toHaveBeenCalledWith(
        'accessToken',
        'access-token',
        expect.any(Object),
      );
      expect(response.cookie).toHaveBeenCalledWith(
        'refreshToken',
        'refresh-token',
        expect.any(Object),
      );
      expect(result).toEqual({
        message: 'Google login successful',
        user: {
          id: 'user-1',
          fullName: 'Google User',
          email: 'google@example.com',
          roles: [],
          activeRole: 'FARM_OWNER',
        },
      });
    });
  });

  describe('switchRole', () => {
    it('should switch role and set access token cookie', async () => {
      const dto = {
        role: 'FARM_OWNER',
      };

      const request = {
        user: {
          userId: 'user-1',
          sessionId: 'session-1',
          activeRole: null,
        },
      };

      const response = {
        cookie: vi.fn(),
      };

      vi.mocked(authService.switchRole).mockResolvedValue({
        message: 'Role switched successfully',
        activeRole: 'FARM_OWNER',
        accessToken: 'new-access-token',
      } as never);

      const result = await authController.switchRole(
        request.user as never,
        dto as never,
        response as never,
      );

      expect(authService.switchRole).toHaveBeenCalledWith(request.user, dto);

      expect(response.cookie).toHaveBeenCalledWith(
        'accessToken',
        'new-access-token',
        expect.any(Object),
      );

      expect(result).toEqual({
        message: 'Role switched successfully',
        activeRole: 'FARM_OWNER',
      });
    });
  });

  describe('forgotPassword', () => {
    it('should always return a generic message', async () => {
      const body = { email: 'missing@example.com' };
      vi.mocked(passwordResetService.forgotPassword).mockResolvedValue();

      const result = await authController.forgotPassword(body as never);

      expect(passwordResetService.forgotPassword).toHaveBeenCalledWith(body);
      expect(result.message).toContain('If an account');
    });
  });

  describe('resetPassword', () => {
    it('should delegate to the password reset service', async () => {
      const body = {
        token: 'token',
        newPassword: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
      };
      vi.mocked(passwordResetService.resetPassword).mockResolvedValue({
        message: 'Password reset successfully',
      });

      await expect(
        authController.resetPassword(body as never),
      ).resolves.toEqual({ message: 'Password reset successfully' });
      expect(passwordResetService.resetPassword).toHaveBeenCalledWith(body);
    });
  });
});
