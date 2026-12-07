// Catalog source backed by PostgreSQL through Prisma.
//
// Selects published Arizona listing versions that are still before day 60
// after their last valid confirmation, with an explicit field list of public
// or generalized values. Confidential location details are never selected.
// The search service re-checks publication, state and freshness as well.
// Program profiles use the same filter for one program-location, plus that
// version's facts and evidence; internal source excerpts are never selected.
// The clock is the real one unless a test supplies another.
import { toListingRecord } from "./listing-record.js";
import { freshnessCutoff } from "./freshness.js";
import { toProfileRecord, toEvidenceRecord } from "./profile.js";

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
  // This version's typed waiting periods (nested, so no other version's rows).
  waitPeriods: { select: { activity: true, state: true, days: true, note: true }, orderBy: { activity: "asc" } },
  familyFacts: { select: { topic: true, state: true, maxCount: true, minAgeYears: true, maxAgeYears: true, note: true }, orderBy: { topic: "asc" } },
  employmentFacts: { select: { topic: true, state: true, note: true }, orderBy: { topic: "asc" } },
  aidFacts: { select: { topic: true, state: true, documentation: true, note: true }, orderBy: { topic: "asc" } },
  accessibilityFacts: { select: { topic: true, state: true, scope: true, note: true }, orderBy: { topic: "asc" } },
  transportFacts: { select: { topic: true, state: true, chargeState: true, chargeCents: true, chargeBasis: true, destinations: true, note: true }, orderBy: { topic: "asc" } },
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
    waits: row.waitPeriods ?? [],
    family: row.familyFacts ?? [],
    employment: row.employmentFacts ?? [],
    transport: row.transportFacts ?? [],
    accessibility: row.accessibilityFacts ?? [],
    aid: row.aidFacts ?? [],
  });
}

export function publishedListingWhere(now) {
  return {
    status: "PUBLISHED",
    lastValidConfirmationAt: { gt: freshnessCutoff(now) },
    programLocation: { location: { state: "AZ" } },
  };
}

// Source evidence fields a public profile may use. The excerpt and the
// original (pre-review) value are not selected here: displayable excerpts
// are fetched separately, so an internal excerpt never leaves the database.
export const PUBLIC_EVIDENCE_SELECT = Object.freeze({
  id: true,
  fieldKey: true,
  sourceType: true,
  sourceTitle: true,
  sourceUrl: true,
  excerptDisplayable: true,
  reviewedValue: true,
  retrievedAt: true,
  confirmedAt: true,
  reviewedAt: true,
});

// The listing fields plus what a profile adds: external references, the
// program-location's participation settings, and this version's own facts
// and evidence (nested relations, so another version's rows cannot appear).
export const PROFILE_SELECT = Object.freeze({
  ...PUBLISHED_LISTING_SELECT,
  publicWebsite: true,
  publicPhone: true,
  programLocation: {
    select: {
      ...PUBLISHED_LISTING_SELECT.programLocation.select,
      participationStatus: true,
      inquiriesEnabled: true,
      applicationsEnabled: true,
    },
  },
  facts: { select: { factKey: true, state: true, statement: true }, orderBy: { factKey: "asc" } },
  // Withdrawn evidence (kept for history because it no longer certifies this version's content) is never public.
  sourceEvidence: { where: { withdrawnAt: null }, select: PUBLIC_EVIDENCE_SELECT, orderBy: { id: "asc" } },
});

export function profileFromDatabaseRow(row, excerptsById = new Map()) {
  const programLocation = row.programLocation;
  return toProfileRecord({
    version: row,
    programLocation,
    program: programLocation.program,
    organization: programLocation.program.organization,
    location: programLocation.location,
    facts: row.facts,
    waits: row.waitPeriods ?? [],
    family: row.familyFacts ?? [],
    employment: row.employmentFacts ?? [],
    transport: row.transportFacts ?? [],
    accessibility: row.accessibilityFacts ?? [],
    aid: row.aidFacts ?? [],
    evidence: row.sourceEvidence.map((e) => toEvidenceRecord(e, e.excerptDisplayable ? excerptsById.get(e.id) ?? null : null)),
  });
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
    // The published, current Arizona version for one program-location, or
    // null. The profile service checks visibility again with the same clock.
    async getProfile(programLocationId, { now = clock() } = {}) {
      const prisma = await getClient();
      const row = await prisma.listingVersion.findFirst({
        where: { ...publishedListingWhere(now), programLocationId },
        select: PROFILE_SELECT,
      });
      if (!row) return null;
      const displayable = row.sourceEvidence.filter((e) => e.excerptDisplayable).map((e) => e.id);
      const excerpts = displayable.length
        ? await prisma.sourceEvidence.findMany({ where: { id: { in: displayable }, listingVersionId: row.id, excerptDisplayable: true, withdrawnAt: null }, select: { id: true, excerpt: true } })
        : [];
      return profileFromDatabaseRow(row, new Map(excerpts.map((e) => [e.id, e.excerpt])));
    },
  });
}
