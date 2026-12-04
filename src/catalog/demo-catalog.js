// Fictional demonstration catalog, served from memory.
//
// Built from the same fixtures the database seed uses (prisma/seed-data.js),
// so `npm run dev` can demonstrate search and program profiles without a
// database. Every record
// is fictional and labeled as such. Configuration refuses this source in
// production. It reads published listing versions only and never reads the
// confidential location fixtures.
//
// SIMULATED CLOCK. The fixtures carry fixed confirmation dates (Nov 19,
// 2026). So the demonstration behaves the same whenever it is run, this
// source checks listing freshness as of a fixed simulated date, DEMO_AS_OF,
// which the pages label. Without it, every fixture would pass day 60 on
// Jan 18, 2027 and the demo would show nothing. Tests pass `asOf` to control
// the clock. The database source always uses the real clock.
import * as fixtures from "../../prisma/seed-data.js";
import { toListingRecord } from "./listing-record.js";
import { toProfileRecord, toEvidenceRecord } from "./profile.js";

export const DEMO_AS_OF = new Date("2026-11-24T19:00:00.000Z");

export function publishedListingsFrom(data) {
  const programLocations = new Map(data.programLocations.map((pl) => [pl.id, pl]));
  const programs = new Map(data.programs.map((p) => [p.id, p]));
  const organizations = new Map(data.organizations.map((o) => [o.id, o]));
  const locations = new Map(data.locations.map((l) => [l.id, l]));
  const waits = data.listingWaitPeriods ?? [];
  const family = data.listingFamilyFacts ?? [];
  const employment = data.listingEmploymentFacts ?? [];
  const transport = data.listingTransportFacts ?? [];
  const accessibility = data.listingAccessibilityFacts ?? [];
  const aid = data.listingAidFacts ?? [];

  return data.listingVersions
    .filter((version) => version.status === "PUBLISHED")
    .map((version) => {
      const programLocation = programLocations.get(version.programLocationId);
      const program = programs.get(programLocation.programId);
      return toListingRecord({
        version,
        programLocationId: programLocation.id,
        program,
        organization: organizations.get(program.organizationId),
        location: locations.get(programLocation.locationId),
        // This version's typed waits only, never a superseded version's.
        waits: waits.filter((w) => w.listingVersionId === version.id),
        family: family.filter((f) => f.listingVersionId === version.id),
        employment: employment.filter((f) => f.listingVersionId === version.id),
        transport: transport.filter((f) => f.listingVersionId === version.id),
        accessibility: accessibility.filter((f) => f.listingVersionId === version.id),
        aid: aid.filter((f) => f.listingVersionId === version.id),
      });
    });
}

// One profile per program-location with a published version: that version's
// facts and evidence only (never a superseded version's), its
// program-location's participation settings, and evidence excerpts only
// where a reviewer marked them displayable. Confidential location fixtures
// are never read.
export function publishedProfilesFrom(data) {
  const programLocations = new Map(data.programLocations.map((pl) => [pl.id, pl]));
  const programs = new Map(data.programs.map((p) => [p.id, p]));
  const organizations = new Map(data.organizations.map((o) => [o.id, o]));
  const locations = new Map(data.locations.map((l) => [l.id, l]));
  const facts = data.listingFacts ?? [];
  const evidence = data.sourceEvidence ?? [];
  const waits = data.listingWaitPeriods ?? [];
  const family = data.listingFamilyFacts ?? [];
  const employment = data.listingEmploymentFacts ?? [];
  const transport = data.listingTransportFacts ?? [];
  const accessibility = data.listingAccessibilityFacts ?? [];
  const aid = data.listingAidFacts ?? [];

  const profiles = new Map();
  for (const version of data.listingVersions.filter((v) => v.status === "PUBLISHED")) {
    const programLocation = programLocations.get(version.programLocationId);
    const program = programs.get(programLocation.programId);
    profiles.set(
      programLocation.id,
      toProfileRecord({
        version,
        programLocation,
        program,
        organization: organizations.get(program.organizationId),
        location: locations.get(programLocation.locationId),
        facts: facts.filter((f) => f.listingVersionId === version.id),
        waits: waits.filter((w) => w.listingVersionId === version.id),
        family: family.filter((f) => f.listingVersionId === version.id),
        employment: employment.filter((f) => f.listingVersionId === version.id),
        transport: transport.filter((f) => f.listingVersionId === version.id),
        accessibility: accessibility.filter((f) => f.listingVersionId === version.id),
        aid: aid.filter((f) => f.listingVersionId === version.id),
        evidence: evidence.filter((e) => e.listingVersionId === version.id).map((e) => toEvidenceRecord(e, e.excerptDisplayable === true ? e.excerpt : null)),
      }),
    );
  }
  return profiles;
}

export function createDemoCatalog({ data = fixtures, asOf = DEMO_AS_OF } = {}) {
  const listings = Object.freeze(publishedListingsFrom(data));
  const profiles = publishedProfilesFrom(data);
  const simulatedDate = new Date(asOf.getTime());
  return Object.freeze({
    kind: "demo",
    isDemo: true,
    simulatedDate,
    now: () => new Date(simulatedDate.getTime()),
    // Freshness is applied by the search and profile services with now().
    listPublished: async () => listings,
    getProfile: async (programLocationId) => profiles.get(programLocationId) ?? null,
  });
}
