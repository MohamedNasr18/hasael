import { FarmType, InvestmentStatus } from '../../generated/prisma/enums.js';
const string = { type: 'string' };
const uuid = { ...string, format: 'uuid' };
const date = { ...string, format: 'date-time' };
const optionalDate = { ...date, nullable: true };
const nullable = { ...string, nullable: true };
const integer = { type: 'integer', minimum: 0 };
const decimal = {
  ...string,
  example: '125.00',
  pattern: '^[0-9]+[.][0-9]{2}$',
};
function object<T extends Record<string, object>>(properties: T) {
  return { type: 'object', properties, required: Object.keys(properties) };
}
function page(items: ReturnType<typeof object>) {
  return object({
    items: { type: 'array', items },
    total: integer,
    page: integer,
    limit: integer,
  });
}
export const farmPage = page(
  object({
    id: uuid,
    name: string,
    description: nullable,
    farmType: { ...string, enum: Object.values(FarmType) },
    country: nullable,
    city: nullable,
    address: nullable,
    sizeInHectares: { type: 'number', nullable: true },
    images: { type: 'array', items: string },
    opportunityCount: integer,
    createdAt: date,
    updatedAt: date,
  }),
);
export const opportunityPage = page(
  object({
    id: uuid,
    title: string,
    status: { ...string, enum: Object.values(InvestmentStatus) },
    farmId: uuid,
    farmName: string,
    currency: string,
    unitPrice: decimal,
    totalUnits: integer,
    committedUnits: integer,
    availableUnits: integer,
    fundingTarget: decimal,
    committedAmount: decimal,
    remainingCommitmentAmount: decimal,
    commitmentProgressPercentage: {
      ...decimal,
      description:
        'Committed units as a percentage, rounded half up to two decimals. Zero for a zero target. No payment verification.',
    },
    investmentDeadline: optionalDate,
    expectedHarvestDate: optionalDate,
    endDate: optionalDate,
    createdAt: date,
    rejectionReason: {
      ...nullable,
      description: 'Review feedback on returned drafts.',
    },
    isInvestmentDeadlinePassed: { type: 'boolean' },
  }),
);
export const dashboardSchema = object({
  summary: object({
    totalFarms: integer,
    totalLandAreaHectares: {
      ...decimal,
      nullable: true,
      description:
        'Sum of known areas. Empty portfolios return 0.00 and all-unknown portfolios return null.',
    },
    farmsWithoutArea: integer,
    totalOpportunities: integer,
    openOpportunities: integer,
  }),
  opportunityStats: object({
    draft: integer,
    pendingReview: integer,
    open: integer,
    fullySubscribed: integer,
    closed: integer,
    cancelled: integer,
  }),
  farms: farmPage,
  recentOpportunities: opportunityPage,
  upcomingEvents: {
    type: 'array',
    items: object({
      type: {
        ...string,
        enum: ['INVESTMENT_DEADLINE', 'EXPECTED_HARVEST', 'PLANNED_END'],
      },
      date,
      opportunityId: uuid,
      opportunityTitle: string,
      farmId: uuid,
      farmName: string,
    }),
  },
  generatedAt: date,
});
