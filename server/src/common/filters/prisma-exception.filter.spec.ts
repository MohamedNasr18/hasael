import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { PrismaExceptionFilter } from './prisma-exception.filter.js';

function createHost() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const response = { status };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
    }),
  };

  return { host, status, json };
}

function prismaError(code: string, meta?: Record<string, unknown>) {
  return {
    code,
    meta,
    message: 'database error with internal details',
    stack: 'stack',
  } as never;
}

describe('PrismaExceptionFilter', () => {
  it('maps P2002 to 409 without leaking database details', () => {
    const filter = new PrismaExceptionFilter();
    const { host, status, json } = createHost();

    filter.catch(prismaError('P2002', { target: ['email'] }), host as never);

    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith({
      statusCode: 409,
      message: 'A record with this email already exists',
    });
  });

  it('maps P2025 to 404', () => {
    const filter = new PrismaExceptionFilter();
    const { host, status, json } = createHost();

    filter.catch(prismaError('P2025'), host as never);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith({
      statusCode: 404,
      message: 'Resource not found',
    });
  });

  it('maps P2004 (a failed constraint) to 400', () => {
    const filter = new PrismaExceptionFilter();
    const { host, status, json } = createHost();

    filter.catch(prismaError('P2004'), host as never);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      statusCode: 400,
      message: 'A provided value violates a database constraint',
    });
  });

  it('maps a raw CHECK violation (23514) to 400', () => {
    const filter = new PrismaExceptionFilter();
    const { host, status, json } = createHost();

    filter.catch(prismaError('23514'), host as never);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      statusCode: 400,
      message: 'A provided value violates a database constraint',
    });
  });

  it('maps unknown Prisma errors to a safe 500', () => {
    const filter = new PrismaExceptionFilter();
    const { host, status, json } = createHost();
    const logger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    filter.catch(prismaError('P9999'), host as never);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      statusCode: 500,
      message: 'Internal server error',
    });
    expect(logger).toHaveBeenCalled();
    logger.mockRestore();
  });
});
