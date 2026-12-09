import type { Prisma } from '../../../generated/prisma/client.js';
import { Role } from '../../../generated/prisma/enums.js';

export async function ensureRoleProfile(
  client: Prisma.TransactionClient,
  userId: string,
  role: Role,
): Promise<void> {
  switch (role) {
    case Role.INVESTOR:
      await client.investorProfile.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      return;
    case Role.FARM_OWNER:
      await client.farmOwnerProfile.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      return;
    case Role.SERVICE_PROVIDER:
      await client.serviceProviderProfile.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      return;
    default:
      return;
  }
}
