import {
  BeforeApplicationShutdown,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  BoundedConcurrency,
  CapacityError,
} from '../../common/utils/bounded-concurrency.js';
import { integerSetting } from '../../config/environment.js';
import { renderPaymentReceipt } from './payment-receipt.js';
import type { ReceiptData } from './payment-result.service.js';

/** Renders running at shutdown get this long before they are aborted. */
const SHUTDOWN_DRAIN_MS = 20_000;

/**
 * Bounds PDF receipt rendering (each render launches a headless Chromium):
 * a few at a time, a short queue, and a time limit per render. Every slot and
 * browser is released on success, failure, timeout and shutdown.
 */
@Injectable()
export class ReceiptRendererService implements BeforeApplicationShutdown {
  private readonly slots = new BoundedConcurrency({
    concurrency: integerSetting('RECEIPT_CONCURRENCY', 2),
    queueLimit: integerSetting('RECEIPT_QUEUE_LIMIT', 10),
    queueTimeoutMs: integerSetting('RECEIPT_QUEUE_TIMEOUT_MS', 30_000),
  });
  private readonly renderTimeoutMs = integerSetting(
    'RECEIPT_RENDER_TIMEOUT_MS',
    30_000,
  );
  private readonly renders = new Map<Promise<unknown>, AbortController>();

  async render(data: ReceiptData, language: 'en' | 'ar'): Promise<Buffer> {
    let release: () => void;
    try {
      release = await this.slots.acquire();
    } catch (error) {
      if (error instanceof CapacityError)
        throw new ServiceUnavailableException(
          'Receipt generation is busy. Please try again shortly.',
        );
      throw error;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.renderTimeoutMs);
    const render = renderPaymentReceipt(data, language, controller.signal);
    this.renders.set(render, controller);
    try {
      return await render;
    } catch (error) {
      if (controller.signal.aborted)
        throw new ServiceUnavailableException(
          'Receipt generation did not finish in time. Please try again.',
        );
      throw error;
    } finally {
      clearTimeout(timer);
      this.renders.delete(render);
      release();
    }
  }

  async beforeApplicationShutdown() {
    this.slots.close();
    if (this.renders.size === 0) return;
    let timer: NodeJS.Timeout | undefined;
    const settled = Promise.allSettled([...this.renders.keys()]);
    const finished = await Promise.race([
      settled.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), SHUTDOWN_DRAIN_MS);
      }),
    ]);
    clearTimeout(timer);
    if (!finished) {
      for (const controller of this.renders.values()) controller.abort();
      await settled;
    }
  }
}
