import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  BadRequestException,
  StreamableFile,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { Role, PaymentStatus } from '../../generated/prisma/enums.js';
import { PaymentsService } from './payments.service.js';
import { PaymentResultService } from './payment-result.service.js';
import { ReceiptRendererService } from './receipt-renderer.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly results: PaymentResultService,
    private readonly receipts: ReceiptRendererService,
  ) {}
  @Post('investments/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'no-store')
  initiate(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payments.initiate(userId, id);
  }
  @Post('paymob/webhook')
  @HttpCode(200)
  webhook(@Body() body: unknown, @Query('hmac') hmac: string) {
    return this.payments.webhook(body, hmac);
  }
  @Get('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'no-store')
  mine(
    @CurrentUser('userId') userId: string,
    @Query('page') page = '1',
    @Query('status') status?: string,
  ) {
    return this.payments.list(userId, this.page(page, status), status);
  }
  @Get('me/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'no-store')
  detail(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payments.detail(userId, id);
  }
  @Get('me/:id/result')
  @UseGuards(JwtAuthGuard, ActiveRoleGuard)
  @Roles(Role.INVESTOR)
  @Header('Cache-Control', 'no-store')
  result(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.results.result(userId, id);
  }
  @Get(':id/receipt')
  @UseGuards(JwtAuthGuard, ActiveRoleGuard)
  @Roles(Role.INVESTOR, Role.ADMIN)
  @Header('Cache-Control', 'no-store')
  async receipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('lang') lang = 'en',
  ) {
    if (lang !== 'en' && lang !== 'ar')
      throw new BadRequestException('Unsupported receipt language');
    const data = await this.results.receipt(
      user.userId,
      id,
      user.activeRole === Role.ADMIN,
    );
    const pdf = await this.receipts.render(data, lang);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="${data.receiptReference}.pdf"`,
    });
  }
  @Get('admin')
  @UseGuards(JwtAuthGuard, ActiveRoleGuard)
  @Roles(Role.ADMIN)
  @Header('Cache-Control', 'no-store')
  admin(
    @Query('page') page = '1',
    @Query('status') status?: string,
    @Query('review') review?: string,
  ) {
    return this.payments.list(
      undefined,
      this.page(page, status),
      status,
      review === 'true',
    );
  }
  @Post('admin/:id/review')
  @UseGuards(JwtAuthGuard, ActiveRoleGuard)
  @Roles(Role.ADMIN)
  review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('note') note: unknown,
    @CurrentUser('userId') adminId: string,
  ) {
    if (typeof note !== 'string' || !note.trim() || note.length > 2000)
      throw new BadRequestException('Invalid review note');
    return this.payments.review(id, note.trim(), adminId);
  }
  private page(page: string, status?: string) {
    const value = Number(page);
    if (
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > 100000 ||
      (status && !Object.values(PaymentStatus).some((item) => item === status))
    )
      throw new BadRequestException('Invalid filter');
    return value;
  }
}
