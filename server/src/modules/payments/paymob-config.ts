/**
 * Paymob test-mode settings, shared by the provider (checked on every use) and
 * the startup validation (checked once in production). Only test keys and a
 * test integration are accepted; live payments cannot be configured.
 */
export interface PaymobSettings {
  secret: string;
  publicKey: string;
  hmac: string;
  integrationId: number;
  notification: string;
  redirect: string;
}

export function readPaymobSettings(
  env: Record<string, unknown> = process.env,
): { settings?: PaymobSettings; invalidFields: string[] } {
  const value = (key: string) =>
    typeof env[key] === 'string' ? (env[key] as string) : undefined;
  const mode = value('PAYMOB_MODE');
  const secret = value('PAYMOB_SECRET_KEY');
  const publicKey = value('PAYMOB_PUBLIC_KEY');
  const hmac = value('PAYMOB_HMAC_SECRET');
  const integrationId = Number(value('PAYMOB_INTEGRATION_ID'));
  const notification = value('PAYMOB_NOTIFICATION_URL');
  const redirect = value('PAYMOB_REDIRECTION_URL');
  const redirectProtocol =
    redirect && URL.canParse(redirect) ? new URL(redirect).protocol : undefined;
  const invalidFields = [
    mode !== 'test' && 'PAYMOB_MODE',
    (!secret || !/^(egy_)?sk_test_/.test(secret)) && 'PAYMOB_SECRET_KEY',
    (!publicKey || !/^(egy_)?pk_test_/.test(publicKey)) && 'PAYMOB_PUBLIC_KEY',
    !hmac && 'PAYMOB_HMAC_SECRET',
    (!Number.isSafeInteger(integrationId) || integrationId <= 0) &&
      'PAYMOB_INTEGRATION_ID',
    (!notification?.startsWith('https://') || !URL.canParse(notification)) &&
      'PAYMOB_NOTIFICATION_URL',
    redirectProtocol !== 'http:' &&
      redirectProtocol !== 'https:' &&
      'PAYMOB_REDIRECTION_URL',
  ].filter((field): field is string => Boolean(field));
  if (invalidFields.length > 0) return { invalidFields };
  return {
    invalidFields,
    settings: {
      secret: secret!,
      publicKey: publicKey!,
      hmac: hmac!,
      integrationId,
      notification: notification!,
      redirect: redirect!,
    },
  };
}
