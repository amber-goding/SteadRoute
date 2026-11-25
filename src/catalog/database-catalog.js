// Catalog source backed by PostgreSQL through Prisma.
//
// Selects published Arizona listing versions that are still before day 60
// after their last valid confirmation, with an explicit field list of public
// or generalized values. Confidential location details are never selected.
// The search service re-checks publication, state and freshness as well.
// The clock is the real one unless a test supplies another.
import { toListingRecord } from "./listing-record.js";
import { freshnessCutoff } from "./freshness.js";

export const PUBLISHED_LISTING_SELECT = Object.freeze({
  id: true,
  status: true,
  listingType: true,
  intakeStatus: true,
  summary: true,
  recurringCostState: true,
  recurringCostMinCents: true,
  recurringCostMaxCents: true,
  recurringBillingPeriod: true,
  recurringCostBasis: true,
  recurringCostNote: true,
  upfrontCostState: true,
  upfrontCostCents: true,
  upfrontCostNote: true,
  lastValidConfirmationAt: true,
  reviewedAt: true,
  publishedAt: true,
  programLocation: {
    select: {
      id: true,
      program: { select: { name: true, category: true, organization: { select: { publicName: true, legalName: true, isFictional: true } } } },
      location: { select: { city: true, state: true, postalCode: true, publicLatitude: true, publicLongitude: true, coordinatePrecision: true, isFictional: true } },
    },
  },
});

export function fromDatabaseRow(row) {
  const programLocation = row.programLocation;
  return toListingRecord({
    version: row,
    programLocationId: programLocation.id,
    program: programLocation.program,
    organization: programLocation.program.organization,
    location: programLocation.location,
  });
}

export function publishedListingWhere(now) {
  return {
    status: "PUBLISHED",
    lastValidConfirmationAt: { gt: freshnessCutoff(now) },
    programLocation: { location: { state: "AZ" } },
  };
}

export function createDatabaseCatalog(getClient, { clock = () => new Date() } = {}) {
  return Object.freeze({
    kind: "database",
    isDemo: false,
    simulatedDate: null,
    now: clock,
    async listPublished({ now = clock() } = {}) {
      const prisma = await getClient();
      const rows = await prisma.listingVersion.findMany({
        where: publishedListingWhere(now),
        select: PUBLISHED_LISTING_SELECT,
        orderBy: { id: "asc" },
      });
      return rows.map(fromDatabaseRow);
    },
  });
}
