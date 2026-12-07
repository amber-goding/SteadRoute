// Upserts the fictional fixtures by fixed ID inside a transaction client.
// Used by the seed script and by database tests that load the fixtures in a
// transaction they roll back. Never deletes anything.

const omitId = ({ id, ...rest }) => rest;

async function upsertAll(delegate, rows, { appendOnly = false } = {}) {
  for (const row of rows) {
    await delegate.upsert({ where: { id: row.id }, create: row, update: appendOnly ? {} : omitId(row) });
  }
  return rows.length;
}

export async function applyFixtures(tx, data) {
  return {
    agencies: await upsertAll(tx.agency, data.agencies),
    facilities: await upsertAll(tx.facility, data.facilities),
    accounts: await upsertAll(tx.account, data.accounts),
    organizations: await upsertAll(tx.organization, data.organizations),
    programs: await upsertAll(tx.program, data.programs),
    locations: await upsertAll(tx.location, data.locations),
    locationConfidentialDetails: await upsertAll(tx.locationConfidentialDetail, data.locationConfidentialDetails),
    programLocations: await upsertAll(tx.programLocation, data.programLocations),
    listingVersions: await upsertAll(tx.listingVersion, data.listingVersions),
    listingFacts: await upsertAll(tx.listingFact, data.listingFacts),
    listingWaitPeriods: await upsertAll(tx.listingWaitPeriod, data.listingWaitPeriods),
    listingFamilyFacts: await upsertAll(tx.listingFamilyFact, data.listingFamilyFacts),
    listingEmploymentFacts: await upsertAll(tx.listingEmploymentFact, data.listingEmploymentFacts),
    listingTransportFacts: await upsertAll(tx.listingTransportFact, data.listingTransportFacts),
    listingAccessibilityFacts: await upsertAll(tx.listingAccessibilityFact, data.listingAccessibilityFacts),
    listingAidFacts: await upsertAll(tx.listingAidFact, data.listingAidFacts),
    listingReentryFacts: await upsertAll(tx.listingReentryFact, data.listingReentryFacts),
    sourceEvidence: await upsertAll(tx.sourceEvidence, data.sourceEvidence),
    participantProfiles: await upsertAll(tx.participantProfile, data.participantProfiles),
    accessAssignments: await upsertAll(tx.accessAssignment, data.accessAssignments),
    participantCapabilities: await upsertAll(tx.participantCapability, data.participantCapabilities),
    participantCapabilityChanges: await upsertAll(tx.participantCapabilityChange, data.participantCapabilityChanges, { appendOnly: true }),
  };
}
