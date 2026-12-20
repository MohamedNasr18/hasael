export class CapacityError extends Error {
  override name = 'CapacityError';
  constructor(readonly reason: 'full' | 'timeout' | 'closed') {
    super(`No capacity (${reason})`);
  }
}

interface Waiter {
  grant: () => void;
  fail: (error: CapacityError) => void;
}

/**
 * A small in-process limiter: at most `concurrency` holders, at most
 * `queueLimit` waiters, each waiting at most `queueTimeoutMs`.
 */
export class BoundedConcurrency {
  private active = 0;
  private closed = false;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly options: {
      concurrency: number;
      queueLimit: number;
      queueTimeoutMs: number;
    },
  ) {}

  get activeCount() {
    return this.active;
  }

  get waitingCount() {
    return this.waiters.length;
  }

  /** Resolves with a release function; call it exactly once when done. */
  acquire(): Promise<() => void> {
    if (this.closed) return Promise.reject(new CapacityError('closed'));
    if (this.active < this.options.concurrency) {
      this.active++;
      return Promise.resolve(this.releaser());
    }
    if (this.waiters.length >= this.options.queueLimit)
      return Promise.reject(new CapacityError('full'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new CapacityError('timeout'));
      }, this.options.queueTimeoutMs);
      const waiter: Waiter = {
        grant: () => {
          clearTimeout(timer);
          resolve(this.releaser());
        },
        fail: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      this.waiters.push(waiter);
    });
  }

  /** Rejects every waiter and refuses new requests. Holders keep their slot. */
  close() {
    this.closed = true;
    for (const waiter of this.waiters.splice(0))
      waiter.fail(new CapacityError('closed'));
  }

  private releaser() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      // The slot passes straight to the next waiter.
      if (next) next.grant();
      else this.active--;
    };
  }
}
