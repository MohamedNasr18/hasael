import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

export const callbackFields = [
  'amount_cents',
  'created_at',
  'currency',
  'error_occured',
  'has_parent_transaction',
  'id',
  'integration_id',
  'is_3d_secure',
  'is_auth',
  'is_capture',
  'is_refunded',
  'is_standalone_payment',
  'is_voided',
  'order.id',
  'owner',
  'pending',
  'source_data.pan',
  'source_data.sub_type',
  'source_data.type',
  'success',
];

export type Transaction = {
  id: number;
  amount_cents: number;
  currency: string;
  integration_id: number;
  order: { id: number };
  pending: boolean;
  success: boolean;
  is_auth: boolean;
  error_occured: boolean;
  is_standalone_payment: boolean;
  is_refunded: boolean;
  is_voided: boolean;
  has_parent_transaction: boolean;
  source_data: { type: string };
  is_live?: boolean;
};

export type IntentionInput = {
  id: string;
  amount: number;
  expiration: number;
  name: string;
  email: string;
  phone: string;
};
export abstract class PaymentProvider {
  abstract config(): { integrationId: number };
  abstract create(
    input: IntentionInput,
  ): Promise<{ orderId: string; intentionId: string; checkoutUrl: string }>;
  abstract verify(body: unknown, signature: string): Transaction;
}
export class IntentionRejected extends Error {}

@Injectable()
export class PaymobProvider extends PaymentProvider {
  private readonly logger = new Logger(PaymobProvider.name);

  config() {
    const {
      PAYMOB_MODE: mode,
      PAYMOB_SECRET_KEY: secret,
      PAYMOB_PUBLIC_KEY: publicKey,
      PAYMOB_HMAC_SECRET: hmac,
      PAYMOB_INTEGRATION_ID: integration,
      PAYMOB_NOTIFICATION_URL: notification,
      PAYMOB_REDIRECTION_URL: redirect,
    } = process.env;
    const integrationId = Number(integration);
    const redirectProtocol =
      redirect && URL.canParse(redirect)
        ? new URL(redirect).protocol
        : undefined;
    const invalidFields = [
      mode !== 'test' && 'PAYMOB_MODE',
      (!secret || !/^(egy_)?sk_test_/.test(secret)) && 'PAYMOB_SECRET_KEY',
      (!publicKey || !/^(egy_)?pk_test_/.test(publicKey)) &&
        'PAYMOB_PUBLIC_KEY',
      !hmac && 'PAYMOB_HMAC_SECRET',
      (!Number.isSafeInteger(integrationId) || integrationId <= 0) &&
        'PAYMOB_INTEGRATION_ID',
      (!notification?.startsWith('https://') || !URL.canParse(notification)) &&
        'PAYMOB_NOTIFICATION_URL',
      redirectProtocol !== 'http:' &&
        redirectProtocol !== 'https:' &&
        'PAYMOB_REDIRECTION_URL',
    ].filter(Boolean);
    if (
      !secret ||
      !publicKey ||
      !hmac ||
      !notification ||
      !redirect ||
      invalidFields.length > 0
    ) {
      this.logger.warn(
        `Invalid test payment configuration: ${invalidFields.join(', ')}`,
      );
      throw new ServiceUnavailableException('Test payments are unavailable');
    }
    return { secret, publicKey, hmac, integrationId, notification, redirect };
  }

  async create(input: IntentionInput) {
    const config = this.config();
    const [first, ...last] = input.name.trim().split(/\s+/);
    const redirect = new URL(config.redirect);
    redirect.searchParams.set('paymentId', input.id);
    const response = await fetch('https://accept.paymob.com/v1/intention/', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Token ${config.secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amount,
        currency: 'EGP',
        payment_methods: [config.integrationId],
        special_reference: input.id,
        expiration: input.expiration,
        notification_url: config.notification,
        redirection_url: redirect.toString(),
        billing_data: {
          first_name: first,
          last_name: last.join(' ') || first,
          email: input.email,
          phone_number: input.phone,
          country: 'EGY',
        },
      }),
    });
    if ([400, 401, 403, 404].includes(response.status))
      throw new IntentionRejected();
    if (!response.ok)
      throw new ServiceUnavailableException('Payment provider unavailable');
    const result = (await response.json()) as {
      id: string;
      intention_order_id: number;
      client_secret: string;
    };
    if (
      !result.id ||
      !Number.isSafeInteger(result.intention_order_id) ||
      !result.client_secret
    )
      throw new ServiceUnavailableException(
        'Invalid payment provider response',
      );
    const url = new URL('https://accept.paymob.com/unifiedcheckout/');
    url.searchParams.set('publicKey', config.publicKey);
    url.searchParams.set('clientSecret', result.client_secret);
    return {
      intentionId: result.id,
      orderId: String(result.intention_order_id),
      checkoutUrl: url.toString(),
    };
  }

  verify(body: unknown, signature: string): Transaction {
    const config = this.config();
    const payload = body as { type?: string; obj?: Record<string, unknown> };
    if (
      payload?.type !== 'TRANSACTION' ||
      !payload.obj ||
      !/^[a-f0-9]{128}$/i.test(signature ?? '')
    )
      throw new UnauthorizedException();
    const values = callbackFields.map((field) =>
      field
        .split('.')
        .reduce<unknown>(
          (value, key) =>
            value && typeof value === 'object'
              ? (value as Record<string, unknown>)[key]
              : undefined,
          payload.obj,
        ),
    );
    if (
      values.some(
        (value) => !['string', 'number', 'boolean'].includes(typeof value),
      )
    )
      throw new UnauthorizedException();
    const digest = createHmac('sha512', config.hmac)
      .update(values.map(String).join(''))
      .digest();
    if (!timingSafeEqual(digest, Buffer.from(signature, 'hex')))
      throw new UnauthorizedException();
    const transaction = payload.obj as unknown as Transaction;
    if (
      transaction.integration_id !== config.integrationId ||
      transaction.is_live === true ||
      transaction.source_data.type !== 'card' ||
      !Number.isSafeInteger(transaction.id) ||
      !Number.isSafeInteger(transaction.order.id) ||
      typeof transaction.success !== 'boolean' ||
      typeof transaction.pending !== 'boolean' ||
      typeof transaction.is_auth !== 'boolean' ||
      typeof transaction.error_occured !== 'boolean' ||
      typeof transaction.is_standalone_payment !== 'boolean' ||
      typeof transaction.is_refunded !== 'boolean' ||
      typeof transaction.is_voided !== 'boolean' ||
      typeof transaction.has_parent_transaction !== 'boolean' ||
      !Number.isSafeInteger(transaction.amount_cents)
    )
      throw new UnauthorizedException();
    return transaction;
  }
}
