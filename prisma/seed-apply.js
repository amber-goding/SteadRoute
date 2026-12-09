// Writes the fictional fixtures by fixed ID inside a transaction client. Never deletes anything.
//
// Default (the development seed, the local demos and database tests): upsert, so running it again updates the same
// rows instead of creating duplicates. With `insertOnly` (the hosted demo initialization, scripts/lib/hosted-init.js):
// plain inserts, so a row that already holds a fixture ID, including one another writer committed while the caller's
// transaction was running, makes the write fail and the caller's transaction roll back. That row is never updated.

const omitId = ({ id, ...rest }) => rest;

async function writeAll(delegate, rows, { appendOnly = false, insertOnly = false } = {}) {
  for (const row of rows) {
    if (insertOnly) await delegate.create({ data: row });
    else await delegate.upsert({ where: { id: row.id }, create: row, update: appendOnly ? {} : omitId(row) });
  }
  return rows.length;
}

export async function applyFixtures(tx, data, { insertOnly = false } = {}) {
  const write = (delegate, rows, options = {}) => writeAll(delegate, rows, { ...options, insertOnly });
  return {
    agencies: await write(tx.agency, data.agencies),
    facilities: await write(tx.facility, data.facilities),
    accounts: await write(tx.account, data.accounts),
    organizations: await write(tx.organization, data.organizations),
    programs: await write(tx.program, data.programs),
    locations: await write(tx.location, data.locations),
    locationConfidentialDetails: await write(tx.locationConfidentialDetail, data.locationConfidentialDetails),
    programLocations: await write(tx.programLocation, data.programLocations),
    listingVersions: await write(tx.listingVersion, data.listingVersions),
    listingFacts: await write(tx.listingFact, data.listingFacts),
    listingWaitPeriods: await write(tx.listingWaitPeriod, data.listingWaitPeriods),
    listingFamilyFacts: await write(tx.listingFamilyFact, data.listingFamilyFacts),
    listingEmploymentFacts: await write(tx.listingEmploymentFact, data.listingEmploymentFacts),
    listingTransportFacts: await write(tx.listingTransportFact, data.listingTransportFacts),
    listingAccessibilityFacts: await write(tx.listingAccessibilityFact, data.listingAccessibilityFacts),
    listingAidFacts: await write(tx.listingAidFact, data.listingAidFacts),
    listingReentryFacts: await write(tx.listingReentryFact, data.listingReentryFacts),
    sourceEvidence: await write(tx.sourceEvidence, data.sourceEvidence),
    participantProfiles: await write(tx.participantProfile, data.participantProfiles),
    accessAssignments: await write(tx.accessAssignment, data.accessAssignments),
    participantCapabilities: await write(tx.participantCapability, data.participantCapabilities),
    participantCapabilityChanges: await write(tx.participantCapabilityChange, data.participantCapabilityChanges, { appendOnly: true }),
  };
}
