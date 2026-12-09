
export function missingProfileFields<T extends Record<string, unknown>>(
  profile: T | null,
  required: readonly string[],
): string[] {
  if (!profile) return [...required];

  return required.filter((field) => {
    const value = profile[field];

    if (value === null || value === undefined) return true;
    if (typeof value === 'string') return value.trim().length === 0;
    if (Array.isArray(value)) return value.length === 0;

    return false;
  });
}
