import { Injectable, Logger, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { BackgroundWork } from '../../common/lifecycle/background-work.js';
import { parseDurationMs } from '../../common/utils/duration.js';
import { describeError } from '../../common/utils/log-safety.js';
import { InvestmentsService } from './investments.service.js';

const SWEEP_INTERVAL_MS = parseDurationMs(
  process.env.INVESTMENT_SWEEP_INTERVAL,
  60_000,
);

@Injectable()
export class InvestmentSweeperService {
  private readonly logger = new Logger(InvestmentSweeperService.name);

  constructor(
    private readonly investments: InvestmentsService,
    @Optional() private readonly work?: BackgroundWork,
  ) {}

  @Interval(SWEEP_INTERVAL_MS)
  async sweep() {
    if (this.work) return this.work.run(() => this.runSweep());
    return this.runSweep();
  }

  private async runSweep() {
    try {
      const { expired } = await this.investments.expireReservations();
      const { cancelled, closed } = await this.investments.settleDueRounds();

      if (expired > 0 || cancelled > 0 || closed > 0) {
        this.logger.log(
          `Investment sweep: ${expired} expired, ${cancelled} cancelled round(s), ${closed} closed round(s)`,
        );
      }
    } catch (error) {
      this.logger.error(`Investment sweep failed: ${describeError(error)}`);
    }
  }
}
