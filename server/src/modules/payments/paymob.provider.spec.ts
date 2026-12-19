import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { PaymobProvider, callbackFields } from './paymob.provider.js';
import { PaymentsService } from './payments.service.js';

describe('Paymob test configuration', () => {
  const validConfig = {
    PAYMOB_MODE: 'test',
    PAYMOB_SECRET_KEY: 'egy_sk_test_fixture',
    PAYMOB_PUBLIC_KEY: 'egy_pk_test_fixture',
    PAYMOB_HMAC_SECRET: 'fixture-hmac',
    PAYMOB_INTEGRATION_ID: '5735031',
    PAYMOB_NOTIFICATION_URL: 'https://example.com/payments/paymob/webhook',
    PAYMOB_REDIRECTION_URL: 'http://localhost:5173/investor/transactions',
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(validConfig)) {
      vi.stubEnv(key, value);
    }
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('accepts valid Egyptian test credentials and callback URLs', () => {
    const config = new PaymobProvider().config();
    expect(config.integrationId).toBe(5735031);
    expect(config.notification).toBe(validConfig.PAYMOB_NOTIFICATION_URL);
    expect(config.redirect).toBe(validConfig.PAYMOB_REDIRECTION_URL);
  });

  it('rejects empty callback URLs before persisting or sending any payment attempt', async () => {
    vi.stubEnv('PAYMOB_NOTIFICATION_URL', '');
    vi.stubEnv('PAYMOB_REDIRECTION_URL', '');
    const transaction = vi.fn();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const service = new PaymentsService(
      { $transaction: transaction } as never,
      {} as never,
      new PaymobProvider(),
    );

    await expect(service.initiate('investor', 'reservation')).rejects.toThrow(
      new ServiceUnavailableException('Test payments are unavailable'),
    );
    expect(transaction).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(Logger.prototype.warn).toHaveBeenCalledWith(
      'Invalid test payment configuration: PAYMOB_NOTIFICATION_URL, PAYMOB_REDIRECTION_URL',
    );
  });

  it.each([
    ['PAYMOB_NOTIFICATION_URL', 'https://'],
    ['PAYMOB_NOTIFICATION_URL', 'http://example.com/webhook'],
    ['PAYMOB_REDIRECTION_URL', '/investor/transactions'],
    ['PAYMOB_REDIRECTION_URL', 'file:///test'],
    ['PAYMOB_SECRET_KEY', 'egy_sk_live_fixture'],
    ['PAYMOB_PUBLIC_KEY', 'egy_pk_live_fixture'],
    ['PAYMOB_HMAC_SECRET', ''],
    ['PAYMOB_MODE', 'live'],
  ])('rejects invalid %s and logs only the field name', (key, value) => {
    vi.stubEnv(key, value);
    expect(() => new PaymobProvider().config()).toThrow(
      'Test payments are unavailable',
    );
    expect(Logger.prototype.warn).toHaveBeenCalledWith(
      `Invalid test payment configuration: ${key}`,
    );
  });
});

describe('Paymob callback authentication', () => {
  it('rejects live configuration', () => {
    vi.stubEnv('PAYMOB_MODE', 'live');
    try {
      expect(() => new PaymobProvider().config()).toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('authenticates the documented fields and rejects modified amounts', () => {
    const provider = new PaymobProvider();
    vi.spyOn(provider, 'config').mockReturnValue({
      secret: 'test',
      publicKey: 'test',
      hmac: 'test-secret',
      integrationId: 12,
      notification: 'https://example.com',
      redirect: 'https://example.com',
    });
    const obj = {
      amount_cents: 100,
      created_at: '2026-12-19',
      currency: 'EGP',
      error_occured: false,
      has_parent_transaction: false,
      id: 11,
      integration_id: 12,
      is_3d_secure: true,
      is_auth: false,
      is_capture: false,
      is_refunded: false,
      is_standalone_payment: true,
      is_voided: false,
      order: { id: 13 },
      owner: 14,
      pending: false,
      source_data: { pan: '1234', sub_type: 'Visa', type: 'card' },
      success: true,
    };
    const fields = callbackFields.map((key) =>
      key
        .split('.')
        .reduce<unknown>(
          (value, part) => (value as Record<string, unknown>)[part],
          obj,
        ),
    );
    const signature = createHmac('sha512', 'test-secret')
      .update(fields.map(String).join(''))
      .digest('hex');
    expect(provider.verify({ type: 'TRANSACTION', obj }, signature).id).toBe(
      11,
    );
    expect(() =>
      provider.verify(
        { type: 'TRANSACTION', obj: { ...obj, amount_cents: 200 } },
        signature,
      ),
    ).toThrow();
  });
});
