// Builds the read-only seed verification report.
//
// Privacy boundary: a value is displayed only when the record it comes from
// is one of the seed's own fixtures (matched by fixed ID) and, for people,
// is marked fictional. This applies to related records too (a participant's
// COIII, a grantor, a scope, a program), so a non-fixture record never
// appears by way of a fixture that points to it. Every row that is not a
// fixture fails verification and is reported as a count, never as details.

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
export const NOT_DISPLAYED = "[not a seed fixture; not displayed]";

export function seededIds(data) {
  const ofCategory = (category) => data.accounts.filter((a) => a.category === category).map((a) => a.id);
  return {
    participants: ofCategory("PARTICIPANT"),
    professionals: ofCategory("PROFESSIONAL"),
    assignments: data.accessAssignments.map((a) => a.id),
    programLocations: data.programLocations.map((p) => p.id),
  };
}

function fixtureSets(data) {
  const set = (rows) => new Set(rows.map((row) => row.id));
  return {
    agencies: set(data.agencies),
    facilities: set(data.facilities),
    accounts: set(data.accounts),
    organizations: set(data.organizations),
    programs: set(data.programs),
    locations: set(data.locations),
    programLocations: set(data.programLocations),
    listingVersions: set(data.listingVersions),
    assignments: set(data.accessAssignments),
  };
}

// Displays a related record's value only if it is a fixture (and, for
// people, fictional); otherwise a fixed placeholder.
function shown(record, fixtures, value, { person = false } = {}) {
  if (!record) return null;
  if (!fixtures.has(record.id) || (person && record.isFictional !== true)) return NOT_DISPLAYED;
  return value(record);
}

export async function buildSeedReport(prisma, data) {
  const lines = [];
  const problems = [];
  const ids = seededIds(data);
  const fx = fixtureSets(data);

  const tables = [
    ["agencies", prisma.agency, data.agencies],
    ["facilities", prisma.facility, data.facilities],
    ["accounts", prisma.account, data.accounts],
    ["participant_profiles", prisma.participantProfile, data.participantProfiles],
    ["access_assignments", prisma.accessAssignment, data.accessAssignments],
    ["participant_capabilities", prisma.participantCapability, data.participantCapabilities],
    ["participant_capability_changes", prisma.participantCapabilityChange, data.participantCapabilityChanges],
    ["organizations", prisma.organization, data.organizations],
    ["programs", prisma.program, data.programs],
    ["locations", prisma.location, data.locations],
    ["location_confidential_details", prisma.locationConfidentialDetail, data.locationConfidentialDetails],
    ["program_locations", prisma.programLocation, data.programLocations],
    ["listing_versions", prisma.listingVersion, data.listingVersions],
    ["listing_facts", prisma.listingFact, data.listingFacts],
    ["listing_wait_periods", prisma.listingWaitPeriod, data.listingWaitPeriods],
    ["listing_family_facts", prisma.listingFamilyFact, data.listingFamilyFacts],
    ["listing_employment_facts", prisma.listingEmploymentFact, data.listingEmploymentFacts],
    ["listing_transport_facts", prisma.listingTransportFact, data.listingTransportFacts],
    ["listing_accessibility_facts", prisma.listingAccessibilityFact, data.listingAccessibilityFacts],
    ["listing_aid_facts", prisma.listingAidFact, data.listingAidFacts],
    ["listing_reentry_facts", prisma.listingReentryFact, data.listingReentryFacts],
    ["source_evidence", prisma.sourceEvidence, data.sourceEvidence],
  ];

  lines.push("Seed fixtures present / expected (total rows in table):");
  for (const [name, delegate, rows] of tables) {
    const present = await delegate.count({ where: { id: { in: rows.map((row) => row.id) } } });
    const total = await delegate.count();
    lines.push(`  ${name.padEnd(32)} ${present}/${rows.length} (${total})`);
    if (present !== rows.length) problems.push(`${name}: ${rows.length - present} seed fixtures missing`);
    // Any row that is not a fixture fails verification, fictional or not.
    if (total > present) problems.push(`${name}: ${total - present} unexpected rows that are not seed fixtures; their details are not displayed`);
  }

  // Counts only: never select names, identifiers or roles of these rows.
  const nonFictional = {
    accounts: await prisma.account.count({ where: { isFictional: false } }),
    agencies: await prisma.agency.count({ where: { isFictional: false } }),
    facilities: await prisma.facility.count({ where: { isFictional: false } }),
    organizations: await prisma.organization.count({ where: { isFictional: false } }),
    locations: await prisma.location.count({ where: { isFictional: false } }),
  };
  const found = Object.entries(nonFictional).filter(([, count]) => count > 0);
  if (found.length > 0) {
    problems.push(`database holds records not marked fictional (${found.map(([table, count]) => `${table}: ${count}`).join(", ")}); their details are not displayed`);
  }

  lines.push("", "Fixture participants (fictional):");
  const participants = await prisma.account.findMany({
    where: { id: { in: ids.participants }, category: "PARTICIPANT", isFictional: true },
    orderBy: { docNumber: "asc" },
    select: {
      id: true,
      displayName: true,
      docNumber: true,
      status: true,
      isFictional: true,
      issuingAgency: { select: { id: true, code: true } },
      participantProfile: {
        select: {
          currentFacility: { select: { id: true, code: true } },
          primaryCoiii: { select: { id: true, displayName: true, isFictional: true } },
        },
      },
    },
  });
  for (const p of participants) {
    // Defense in depth: print only rows that are both fixtures and fictional.
    if (!ids.participants.includes(p.id) || p.isFictional !== true) continue;
    const agency = shown(p.issuingAgency, fx.agencies, (a) => a.code) ?? "no agency";
    const facility = shown(p.participantProfile?.currentFacility, fx.facilities, (f) => f.code) ?? "no profile";
    const coiii = shown(p.participantProfile?.primaryCoiii, fx.accounts, (c) => c.displayName, { person: true }) ?? "unassigned";
    lines.push(`  ${agency}/${p.docNumber} ${p.displayName} [${p.status}] at ${facility}; primary COIII: ${coiii}`);
  }
  if (!participants.some((p) => p.docNumber === "000417A")) problems.push("DOC number 000417A (leading zeros) was not preserved as text");

  lines.push("", "Fixture access assignments (fictional):");
  const assignments = await prisma.accessAssignment.findMany({
    where: { id: { in: ids.assignments }, account: { isFictional: true } },
    orderBy: [{ permissionGroup: "asc" }, { status: "asc" }],
    select: {
      id: true,
      permissionGroup: true,
      scopeType: true,
      status: true,
      grantSource: true,
      account: { select: { id: true, displayName: true, isFictional: true } },
      grantedBy: { select: { id: true, displayName: true, isFictional: true } },
      facility: { select: { id: true, code: true } },
      organization: { select: { id: true, publicName: true } },
      program: { select: { id: true, name: true } },
    },
  });
  for (const a of assignments) {
    if (!ids.assignments.includes(a.id)) continue;
    const holder = shown(a.account, fx.accounts, (acc) => acc.displayName, { person: true });
    if (holder === NOT_DISPLAYED || holder === null) continue;
    const scope =
      shown(a.facility, fx.facilities, (f) => f.code) ??
      shown(a.organization, fx.organizations, (o) => o.publicName) ??
      shown(a.program, fx.programs, (p) => p.name) ??
      "platform";
    const grantor = a.grantSource === "SETUP_COMMAND" ? "setup command" : (shown(a.grantedBy, fx.accounts, (g) => g.displayName, { person: true }) ?? "no grantor");
    lines.push(`  ${a.permissionGroup.padEnd(20)} ${a.scopeType.padEnd(12)} ${scope.padEnd(24)} ${a.status.padEnd(8)} ${holder} (granted by ${grantor})`);
  }

  lines.push("", "Fixture catalog (program-location -> listing versions):");
  const programLocations = await prisma.programLocation.findMany({
    where: { id: { in: ids.programLocations }, location: { isFictional: true }, program: { organization: { isFictional: true } } },
    orderBy: { program: { name: "asc" } },
    select: {
      id: true,
      participationStatus: true,
      inquiriesEnabled: true,
      applicationsEnabled: true,
      program: { select: { id: true, name: true, category: true } },
      location: { select: { id: true, city: true, postalCode: true, isFictional: true } },
      listingVersions: {
        orderBy: { versionNumber: "asc" },
        select: {
          id: true,
          versionNumber: true,
          status: true,
          listingType: true,
          intakeStatus: true,
          recurringCostState: true,
          recurringCostMaxCents: true,
          recurringBillingPeriod: true,
          upfrontCostState: true,
          upfrontCostCents: true,
          _count: { select: { sourceEvidence: true } },
        },
      },
    },
  });
  for (const pl of programLocations) {
    if (!ids.programLocations.includes(pl.id) || pl.location?.isFictional !== true) continue;
    const program = shown(pl.program, fx.programs, (p) => `${p.name} (${p.category})`);
    const location = shown(pl.location, fx.locations, (l) => `${l.city} ${l.postalCode}`);
    const versions = pl.listingVersions.filter((v) => fx.listingVersions.has(v.id));
    const publishedVersions = pl.listingVersions.filter((v) => v.status === "PUBLISHED");
    const current = versions.find((v) => v.status === "PUBLISHED");
    lines.push(`  ${program}, ${location} [${pl.participationStatus}]`);
    lines.push(`    versions: ${versions.map((v) => `v${v.versionNumber} ${v.status}`).join(", ") || "none"}`);
    if (current) {
      const recurring = current.recurringCostState === "CONFIRMED" ? `${dollars(current.recurringCostMaxCents)} ${current.recurringBillingPeriod}` : "Not yet confirmed";
      const upfront = current.upfrontCostState === "CONFIRMED" ? dollars(current.upfrontCostCents) : "Not yet confirmed";
      lines.push(`    ${current.listingType}; intake ${current.intakeStatus}; recurring ${recurring}; upfront ${upfront}; evidence rows ${current._count.sourceEvidence}`);
    }
    if (publishedVersions.length > 1) problems.push(`program-location ${pl.id} has ${publishedVersions.length} published versions`);
    if (pl.participationStatus === "RESEARCH_ONLY" && (pl.inquiriesEnabled || pl.applicationsEnabled)) problems.push(`program-location ${pl.id} is research-only but has interactions enabled`);
  }

  const unknownWithAmount = await prisma.listingVersion.count({
    where: { recurringCostState: "UNKNOWN", OR: [{ recurringCostMinCents: { not: null } }, { recurringCostMaxCents: { not: null } }] },
  });
  if (unknownWithAmount > 0) problems.push(`${unknownWithAmount} listing versions store an amount for an unknown recurring cost`);

  const unattributed = await prisma.accessAssignment.count({
    where: { status: { in: ["ACTIVE", "SUSPENDED"] }, OR: [{ grantedAt: null }, { grantSource: null }, { grantSource: "ACCOUNT", grantedById: null }] },
  });
  if (unattributed > 0) problems.push(`${unattributed} active or suspended assignments lack grant attribution`);

  return { lines, problems };
}
