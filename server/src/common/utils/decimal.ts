import { Prisma } from '../../generated/prisma/client.js';

export function decimalString(value: Prisma.Decimal): string;
export function decimalString(
  value: Prisma.Decimal | null | undefined,
): string | null;
export function decimalString(
  value: Prisma.Decimal | null | undefined,
): string | null {
  return value === null || value === undefined
    ? null
    : new Prisma.Decimal(value).toFixed(2);
}
