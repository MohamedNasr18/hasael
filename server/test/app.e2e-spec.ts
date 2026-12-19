import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/database/prisma.service.js';

// The full application boots without any database: every Prisma access fails
// loudly, so this suite can never read or write a real database.
const noDatabase = new Proxy(
  {},
  {
    get(target, key) {
      // Nest and instrumentation probe providers for promise-likeness, plain
      // object members and lifecycle hooks; anything Prisma-specific throws.
      if (typeof key === 'symbol' || key in target)
        return Reflect.get(target, key);
      if (key === 'then' || /^(on|before)[A-Z]/.test(key)) return undefined;
      throw new Error(
        `AppController e2e must not use the database (${String(key)})`,
      );
    },
  },
);

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(noDatabase)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  afterEach(async () => {
    await app.close();
  });
});
