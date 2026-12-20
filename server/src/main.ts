import 'dotenv/config';

import { NestFactory } from '@nestjs/core';
import { ConsoleLogger, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';
import cookieParser from 'cookie-parser';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter.js';
import { integerSetting } from './config/environment.js';
import { readPaymobSettings } from './modules/payments/paymob-config.js';

async function bootstrap() {
  const jsonLogs = process.env.NODE_ENV === 'production';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    // One JSON object per line in production, for container log collection.
    ...(jsonLogs ? { logger: new ConsoleLogger({ json: true }) } : {}),
  });

  const configService = app.get(ConfigService);
  const isProduction = configService.get<string>('NODE_ENV') === 'production';

  // Behind the host Nginx (one hop) the client address comes from the
  // X-Forwarded-For header Nginx sets. Safe only while the API port is bound to
  // the host loopback interface and Nginx overwrites the header.
  const trustProxyHops = integerSetting(
    'TRUST_PROXY_HOPS',
    isProduction ? 1 : 0,
  );
  if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);
  app.disable('x-powered-by');

  const corsOrigins = (configService.get<string>('CORS_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (isProduction && corsOrigins.length === 0) {
    throw new Error('CORS_ORIGINS must be set in production');
  }

  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true,
  });

  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new PrismaExceptionFilter());

  if (!isProduction) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Hasael API')
      .setDescription(
        'Authentication uses httpOnly cookies. Call the login endpoint once ' +
          '(the browser stores the cookie), then use any protected endpoint ' +
          'from this page.',
      )
      .setVersion('1.0')
      .addCookieAuth('accessToken', {
        type: 'apiKey',
        in: 'cookie',
        name: 'accessToken',
      })
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);

    SwaggerModule.setup('docs', app, document, {
      jsonDocumentUrl: 'docs/json',
      swaggerOptions: {
        persistAuthorization: true,
        withCredentials: true,
      },
    });
  }

  // SIGTERM/SIGINT close the app: background jobs drain, the HTTP server stops
  // and waits for in-flight requests, then the database pool closes.
  app.enableShutdownHooks();

  const port = configService.get<string>('PORT') ?? 3000;
  await app.listen(port);

  // Which services are configured - never their values.
  const configured = (...keys: string[]) =>
    keys.every((key) => configService.get<string>(key)?.trim())
      ? 'configured'
      : 'not configured';
  new Logger('Bootstrap').log(
    `Listening on port ${port}; environment=${configService.get<string>('NODE_ENV') ?? 'development'}; ` +
      `trustProxyHops=${trustProxyHops}; google=${configured('GOOGLE_CLIENT_ID')}; ` +
      `cloudinary=${configured('CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET')}; ` +
      `mail=${configured('MAIL_HOST')}; ` +
      `paymob=${readPaymobSettings().settings ? 'test mode configured' : 'not configured'}`,
  );
}

await bootstrap();
