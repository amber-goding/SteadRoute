// Regression: `npm run db:verify` displays only seed fixtures. Any row that
// is not a fixture fails verification and is reported as a count, and a
// fixture's related records (COIII, grantor, agency, facility, scope,
// program, location, listing version) are shown only if they are fixtures
// too. A fake client returns extra and non-fixture rows on purpose.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";
import { buildSeedReport, seededIds, NOT_DISPLAYED } from "../scripts/lib/seed-report.js";

const OUTSIDER_ID = "11111111-1111-4111-8111-111111111111";
const REAL_NAME = "Real Person Example";
const REAL_DOC = "R1234567";
const EXTRA_COIII = "Extra Fictional COIII";
const EXTRA_GRANTOR = "Extra Fictional Grantor";

const TABLE_ROWS = {
  agency: data.agencies,
  facility: data.facilities,
  account: data.accounts,
  participantProfile: data.participantProfiles,
  accessAssignment: data.accessAssignments,
  participantCapability: data.participantCapabilities,
  participantCapabilityChange: data.participantCapabilityChanges,
  organization: data.organizations,
  program: data.programs,
  location: data.locations,
  locationConfidentialDetail: data.locationConfidentialDetails,
  programLocation: data.programLocations,
  listingVersion: data.listingVersions,
  listingFact: data.listingFacts,
  listingWaitPeriod: data.listingWaitPeriods,
  listingFamilyFact: data.listingFamilyFacts,
  listingEmploymentFact: data.listingEmploymentFacts,
  listingTransportFact: data.listingTransportFacts,
  listingAccessibilityFact: data.listingAccessibilityFacts,
  listingAidFact: data.listingAidFacts,
  listingReentryFact: data.listingReentryFacts,
  sourceEvidence: data.sourceEvidence,
};

const participantA = data.accounts.find((a) => a.docNumber === "000417A");
const fixtureAgency = data.agencies[0];
const fixtureSaguaro = data.facilities[0];
const fixtureCoiii = data.accounts.find((a) => a.displayName === "Fictional COIII, Saguaro");
const supervisorAssignment = data.accessAssignments.find((a) => a.permissionGroup === "SUPERVISOR");
const canyonPl = data.programLocations[0];
const canyonProgram = data.programs.find((p) => p.id === canyonPl.programId);
const canyonLocation = data.locations.find((l) => l.id === canyonPl.locationId);
const canyonPublished = data.listingVersions.find((v) => v.programLocationId === canyonPl.id && v.status === "PUBLISHED");

function participantRow({ outsiderRelations = false } = {}) {
  return {
    id: participantA.id,
    displayName: participantA.displayName,
    docNumber: participantA.docNumber,
    status: "ACTIVE",
    isFictional: true,
    issuingAgency: outsiderRelations ? { id: OUTSIDER_ID, code: "OUTSIDE-AGENCY" } : { id: fixtureAgency.id, code: fixtureAgency.code },
    participantProfile: {
      currentFacility: outsiderRelations ? { id: OUTSIDER_ID, code: "OUTSIDE-FACILITY" } : { id: fixtureSaguaro.id, code: fixtureSaguaro.code },
      // A fictional account that is not a fixture: still never displayed.
      primaryCoiii: outsiderRelations ? { id: OUTSIDER_ID, displayName: EXTRA_COIII, isFictional: true } : { id: fixtureCoiii.id, displayName: fixtureCoiii.displayName, isFictional: true },
    },
  };
}

function assignmentRow({ outsiderRelations = false } = {}) {
  return {
    id: supervisorAssignment.id,
    permissionGroup: "SUPERVISOR",
    scopeType: "FACILITY",
    status: "ACTIVE",
    grantSource: "ACCOUNT",
    account: { id: supervisorAssignment.accountId, displayName: "Fictional Supervisor, Saguaro", isFictional: true },
    grantedBy: outsiderRelations ? { id: OUTSIDER_ID, displayName: EXTRA_GRANTOR, isFictional: true } : { id: supervisorAssignment.grantedById, displayName: "Fictional SteadRoute Administrator", isFictional: true },
    facility: outsiderRelations ? { id: OUTSIDER_ID, code: "OUTSIDE-FACILITY" } : { id: fixtureSaguaro.id, code: fixtureSaguaro.code },
    organization: null,
    program: null,
  };
}

function programLocationRow({ outsiderRelations = false } = {}) {
  const version = (id, n) => ({ id, versionNumber: n, status: n === 2 ? "PUBLISHED" : "SUPERSEDED", listingType: "PROVIDER_MANAGED", intakeStatus: "ACCEPTING_APPLICATIONS", recurringCostState: "CONFIRMED", recurringCostMaxCents: 17500, recurringBillingPeriod: "WEEKLY", upfrontCostState: "CONFIRMED", upfrontCostCents: 15000, _count: { sourceEvidence: 1 } });
  return {
    id: canyonPl.id,
    participationStatus: "PARTICIPATING",
    inquiriesEnabled: false,
    applicationsEnabled: false,
    program: outsiderRelations ? { id: OUTSIDER_ID, name: "Outside Program Name", category: "SOBER_LIVING" } : { id: canyonProgram.id, name: canyonProgram.name, category: canyonProgram.category },
    location: outsiderRelations ? { id: OUTSIDER_ID, city: "Outside City", postalCode: "00000", isFictional: true } : { id: canyonLocation.id, city: canyonLocation.city, postalCode: canyonLocation.postalCode, isFictional: true },
    listingVersions: outsiderRelations ? [version(OUTSIDER_ID, 7)] : [version(canyonPublished.id, 2)],
  };
}

function fakePrisma({ extraRows = {}, nonFictionalAccounts = 0, outsiderRelations = false, includeNonFictionalPeople = false } = {}) {
  const calls = [];
  const accounts = [participantRow({ outsiderRelations })];
  if (includeNonFictionalPeople) {
    accounts.push({ id: OUTSIDER_ID, displayName: REAL_NAME, docNumber: REAL_DOC, status: "ACTIVE", isFictional: false, issuingAgency: null, participantProfile: null });
    accounts.push({ id: seededIds(data).participants[1], displayName: `${REAL_NAME} 2`, docNumber: `${REAL_DOC}2`, status: "ACTIVE", isFictional: false, issuingAgency: null, participantProfile: null });
  }
  const findManyRows = {
    account: accounts,
    accessAssignment: [assignmentRow({ outsiderRelations })],
    programLocation: [programLocationRow({ outsiderRelations })],
  };

  const delegate = (name) => ({
    async count(args) {
      calls.push({ name, op: "count", args });
      if (args?.where?.id?.in) return args.where.id.in.length; // every fixture present
      if (args?.where?.isFictional === false) return name === "account" ? nonFictionalAccounts : 0;
      if (args?.where) return 0;
      return TABLE_ROWS[name].length + (extraRows[name] ?? 0) + (name === "account" ? nonFictionalAccounts : 0);
    },
    async findMany(args) {
      calls.push({ name, op: "findMany", args });
      return findManyRows[name] ?? [];
    },
  });
  return { prisma: Object.fromEntries(Object.keys(TABLE_ROWS).map((n) => [n, delegate(n)])), calls };
}

describe("seed verification report scope", () => {
  it("passes cleanly when the database holds exactly the fixtures", async () => {
    const { prisma } = fakePrisma();
    const { lines, problems } = await buildSeedReport(prisma, data);
    assert.deepEqual(problems, []);
    const output = lines.join("\n");
    assert.match(output, /DEMO-AGENCY\/000417A Fictional Participant A \[ACTIVE\] at SAGUARO; primary COIII: Fictional COIII, Saguaro/);
    assert.match(output, /Fictional Supervisor, Saguaro \(granted by Fictional SteadRoute Administrator\)/);
    assert.match(output, /Canyon Path Residence \(TRANSITIONAL_HOUSING\), Bullhead City 86442/);
  });

  it("fails verification for extra rows that are not fixtures, even fictional ones, using counts only", async () => {
    const { prisma } = fakePrisma({ extraRows: { account: 1, accessAssignment: 2 } });
    const { problems } = await buildSeedReport(prisma, data);
    assert.ok(problems.includes("accounts: 1 unexpected rows that are not seed fixtures; their details are not displayed"));
    assert.ok(problems.includes("access_assignments: 2 unexpected rows that are not seed fixtures; their details are not displayed"));
    assert.equal(problems.length, 2, "nothing else is flagged");
  });

  it("never displays a related record that is not a fixture, even if it is fictional", async () => {
    const { prisma } = fakePrisma({ outsiderRelations: true });
    const { lines } = await buildSeedReport(prisma, data);
    const output = lines.join("\n");
    for (const forbidden of [EXTRA_COIII, EXTRA_GRANTOR, "OUTSIDE-AGENCY", "OUTSIDE-FACILITY", "Outside Program Name", "Outside City", "v7"]) {
      assert.ok(!output.includes(forbidden), `report must not display ${forbidden}`);
    }
    assert.match(output, new RegExp(`primary COIII: ${NOT_DISPLAYED.replace(/[[\]]/g, "\\$&")}`));
    assert.match(output, new RegExp(`granted by ${NOT_DISPLAYED.replace(/[[\]]/g, "\\$&")}`));
  });

  it("restricts person-level queries to seeded fictional records", async () => {
    const { prisma, calls } = fakePrisma();
    await buildSeedReport(prisma, data);
    const ids = seededIds(data);
    const people = calls.find((c) => c.name === "account" && c.op === "findMany");
    assert.deepEqual(people.args.where.id.in, ids.participants);
    assert.equal(people.args.where.isFictional, true);
    const roles = calls.find((c) => c.name === "accessAssignment" && c.op === "findMany");
    assert.deepEqual(roles.args.where.id.in, ids.assignments);
    assert.equal(roles.args.where.account.isFictional, true);
    for (const call of calls.filter((c) => c.op === "findMany")) {
      assert.ok(call.args?.where?.id?.in, `${call.name}.findMany is limited to fixture IDs`);
    }
  });

  it("never prints non-fictional people and flags them as counts only", async () => {
    const { prisma } = fakePrisma({ includeNonFictionalPeople: true, nonFictionalAccounts: 2 });
    const { lines, problems } = await buildSeedReport(prisma, data);
    const output = lines.join("\n");
    assert.ok(!output.includes(REAL_NAME) && !output.includes(REAL_DOC));
    const text = problems.join("\n");
    assert.match(text, /records not marked fictional \(accounts: 2\); their details are not displayed/);
    assert.match(text, /accounts: 2 unexpected rows that are not seed fixtures/);
    assert.ok(!text.includes(REAL_NAME) && !text.includes(REAL_DOC));
  });
});
