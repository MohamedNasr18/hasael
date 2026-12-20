import { describe, expect, it, vi } from 'vitest';
import { BoundedConcurrency } from './bounded-concurrency.js';

describe('receipt capacity', () => {
  it('bounds the queue and transfers a released slot', async () => {
    const slots = new BoundedConcurrency({
      concurrency: 1,
      queueLimit: 1,
      queueTimeoutMs: 500,
    });
    const release = await slots.acquire();
    const waiting = slots.acquire();
    await expect(slots.acquire()).rejects.toMatchObject({ reason: 'full' });
    release();
    (await waiting)();
    expect(slots.activeCount).toBe(0);
  });
  it('times out waiting requests and refuses new work after close', async () => {
    vi.useFakeTimers();
    try {
      const slots = new BoundedConcurrency({
        concurrency: 1,
        queueLimit: 1,
        queueTimeoutMs: 500,
      });
      const release = await slots.acquire();
      const timedOut = expect(slots.acquire()).rejects.toMatchObject({
        reason: 'timeout',
      });
      await vi.advanceTimersByTimeAsync(500);
      await timedOut;
      const closed = expect(slots.acquire()).rejects.toMatchObject({
        reason: 'closed',
      });
      slots.close();
      await closed;
      await expect(slots.acquire()).rejects.toMatchObject({ reason: 'closed' });
      release();
      expect(slots.activeCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
