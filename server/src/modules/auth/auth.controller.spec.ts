import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

describe('AuthController', () => {
  let authController: AuthController;
  let authService: AuthService;

  beforeEach(() => {
    authService = {
      register: vi.fn(),
      login: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
      switchRole: vi.fn(),
      changePassword: vi.fn(),
    } as unknown as AuthService;

    authController = new AuthController(authService);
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
        expect.any(Object),
      );

      expect(response.cookie).toHaveBeenCalledWith(
        'refreshToken',
        'refresh-token',
        expect.any(Object),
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
        request as never,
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
});
