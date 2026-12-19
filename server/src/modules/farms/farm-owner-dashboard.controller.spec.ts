import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { SessionService } from '../auth/services/session.service.js';
import { UserRolesService } from '../users/services/user-roles.service.js';
import { FarmOwnerDashboardController } from './farm-owner-dashboard.controller.js';
import { FarmOwnerDashboardService } from './farm-owner-dashboard.service.js';

describe('farm owner HTTP contract', () => {
  let app: INestApplication;
  const sessions = { validateSessionById: vi.fn() };
  const roles = { hasAnyRole: vi.fn() };
  const service = {
    farms: vi.fn(),
    dashboard: vi.fn(),
    opportunities: vi.fn(),
  };
  const secret = 'isolated-dashboard-test-signing-value';
  const token = new JwtService({ secret }).sign({
    sub: 'mine',
    sessionId: 'session',
    activeRole: 'FARM_OWNER',
  });
  const get = (path: string) =>
    request(app.getHttpServer())
      .get('/farm-owner/' + path)
      .set('Cookie', 'accessToken=' + token);
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [FarmOwnerDashboardController],
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: new ConfigService({ JWT_ACCESS_SECRET: secret }),
        },
        { provide: SessionService, useValue: sessions },
        { provide: UserRolesService, useValue: roles },
        { provide: FarmOwnerDashboardService, useValue: service },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    sessions.validateSessionById.mockResolvedValue({
      activeRole: 'FARM_OWNER',
    });
    roles.hasAnyRole.mockResolvedValue(true);
  });
  afterAll(async () => {
    await app?.close();
  });
  for (const [path, handler] of [
    ['dashboard', service.dashboard],
    ['farms', service.farms],
    ['investment-opportunities', service.opportunities],
  ] as const) {
    it(path + ' requires authentication', async () => {
      await request(app.getHttpServer())
        .get('/farm-owner/' + path)
        .expect(401);
      sessions.validateSessionById.mockResolvedValue(null);
      await get(path).expect(401);
      expect(handler).not.toHaveBeenCalled();
    });
    it(path + ' requires assigned role', async () => {
      roles.hasAnyRole.mockResolvedValue(false);
      await get(path).expect(403);
      expect(roles.hasAnyRole).toHaveBeenCalledWith('mine', ['FARM_OWNER']);
      expect(handler).not.toHaveBeenCalled();
    });
    it.each(['INVESTOR', null])(
      path + ' rejects stale token role when session is %s',
      async (activeRole) => {
        sessions.validateSessionById.mockResolvedValue({ activeRole });
        await get(path).set('X-Active-Role', 'FARM_OWNER').expect(403);
        expect(handler).not.toHaveBeenCalled();
      },
    );
    it(
      path + ' accepts assigned active owners and rejects owner overrides',
      async () => {
        await get(path + '?ownerId=other').expect(400);
        expect(handler).not.toHaveBeenCalled();
        await get(path).expect(200);
        expect(handler.mock.calls[0][0]).toBe('mine');
      },
    );
  }
  it.each([
    'farms?page=0',
    'farms?limit=101',
    'farms?farmType=unknown',
    'farms?sortBy=ownerId',
    'farms?sortOrder=random',
    'farms?search=%20',
    'investment-opportunities?status=REJECTED',
    'investment-opportunities?farmId=invalid',
    'investment-opportunities?sortBy=phone',
  ])('validates %s', async (path) => {
    await get(path).expect(400);
  });
  it('transforms pagination and search', async () => {
    await get('farms?page=2&limit=4&search=%20Farm%20&farmType=CROPS').expect(
      200,
    );
    expect(service.farms).toHaveBeenCalledWith(
      'mine',
      expect.objectContaining({
        page: 2,
        limit: 4,
        search: 'Farm',
        farmType: 'CROPS',
        sortBy: 'createdAt',
        sortOrder: 'desc',
      }),
    );
  });
  it('publishes response schemas and allowed query fields', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    const route = doc.paths['/farm-owner/investment-opportunities'].get!;
    expect(
      route.parameters?.map((p) => ('name' in p ? p.name : '')).sort(),
    ).toEqual([
      'farmId',
      'limit',
      'page',
      'search',
      'sortBy',
      'sortOrder',
      'status',
    ]);
    expect(Object.keys(route.responses)).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '404']),
    );
  });
});
