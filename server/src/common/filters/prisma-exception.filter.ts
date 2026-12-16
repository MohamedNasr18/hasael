import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

import { Prisma } from '../../generated/prisma/client.js';

const STATUS_BY_CODE: Record<number, { status: number; message: string }> = {
  2000: {
    status: HttpStatus.BAD_REQUEST,
    message: 'A provided value is too long for its field',
  },
  2003: {
    status: HttpStatus.BAD_REQUEST,
    message: 'The request references a record that does not exist',
  },
  2014: {
    status: HttpStatus.BAD_REQUEST,
    message: 'The request violates a required relation',
  },
  2025: {
    status: HttpStatus.NOT_FOUND,
    message: 'Resource not found',
  },
};

const CHECK_VIOLATION_CODES = new Set(['P2004', '23514']);

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';

    if (exception.code === 'P2002') {
      status = HttpStatus.CONFLICT;
      const target = exception.meta?.target;
      const fields = Array.isArray(target)
        ? target.join(', ')
        : typeof target === 'string'
          ? target
          : 'field';
      message = `A record with this ${fields} already exists`;
    } else if (CHECK_VIOLATION_CODES.has(exception.code)) {
      status = HttpStatus.BAD_REQUEST;
      message = 'A provided value violates a database constraint';
    } else {
      const mapped = STATUS_BY_CODE[Number(exception.code.slice(1))];
      if (mapped) {
        status = mapped.status;
        message = mapped.message;
      } else {
        this.logger.error(
          `Unhandled Prisma error ${exception.code}: ${exception.message}`,
          exception.stack,
        );
      }
    }

    response.status(status).json({ statusCode: status, message });
  }
}
