/** `jane.doe@example.com` -> `j***@example.com`, for operational logs. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return email[0] + '***' + email.slice(at);
}

/**
 * The error's name and code only. Driver and provider messages can carry SQL,
 * parameter values or connection details, so they are never logged.
 */
export function describeError(error: unknown): string {
  if (!error || typeof error !== 'object') return 'UnknownError';
  const { name, code } = error as { name?: unknown; code?: unknown };
  const label = typeof name === 'string' && name ? name : 'Error';
  return typeof code === 'string' || typeof code === 'number'
    ? `${label} ${code}`
    : label;
}
