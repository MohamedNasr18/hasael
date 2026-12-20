import { Module } from '@nestjs/common';
import { UserModule } from '../users/users.module.js';
import { InvestmentsModule } from '../investments/investments.module.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { ActiveRoleGuard } from '../../common/guards/active-role.guard.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { PaymentResultService } from './payment-result.service.js';
import { PaymentProvider, PaymobProvider } from './paymob.provider.js';
import { ReceiptRendererService } from './receipt-renderer.service.js';
@Module({
  imports: [UserModule, InvestmentsModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PaymentResultService,
    ReceiptRendererService,
    { provide: PaymentProvider, useClass: PaymobProvider },
    RolesGuard,
    ActiveRoleGuard,
  ],
})
export class PaymentsModule {}
