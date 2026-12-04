// Database integrity tests against a disposable PostgreSQL database.
//
// Runs only when TEST_DATABASE_URL is set, after the migrations have been
// applied to that database (`DATABASE_URL=<test url> npx prisma migrate deploy`).
// Every case runs inside a transaction that is always rolled back, so the
// tests leave no rows behind. Never point TEST_DATABASE_URL at shared or
// production data.
import { describe, it as runnerIt, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPrismaClient, createDatabase } from "../../src/db.js";
import { loadConfig } from "../../src/config.js";
import { captureLogger } from "../helpers.js";
import * as seedData from "../../prisma/seed-data.js";
import { buildSeedReport } from "../../scripts/lib/seed-report.js";
import { applyFixtures } from "../../prisma/seed-apply.js";
import { createDatabaseCatalog } from "../../src/catalog/database-catalog.js";
import { createDemoCatalog, DEMO_AS_OF } from "../../src/catalog/demo-catalog.js";
import { searchListings } from "../../src/catalog/search.js";
import { createPlaceIndex } from "../../src/catalog/reference-points.js";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL is not set; this database test did not run.";
// Skip each case individually (not the whole suite) so the runner's summary
// counts every database test that did not run.
const it = (name, fn) => runnerIt(name, { skip }, fn);

class Rollback extends Error {}

describe("database integrity", () => {
  let prisma;

  before(async () => {
    if (!url) return;
    prisma = await createPrismaClient(url);
    const applied = await prisma.$queryRaw`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
    assert.ok(
      applied.some((row) => row.migration_name.endsWith("_foundation")),
      "Apply the migrations to the test database first: DATABASE_URL=<test url> npx prisma migrate deploy",
    );
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  async function inRollback(work) {
    try {
      await prisma.$transaction(
        async (tx) => {
          await work(tx, await fixtures(tx));
          throw new Rollback();
        },
        { timeout: 15000 },
      );
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  }

  // Asserts the work is rejected by the named database constraint.
  async function expectRejected(constraint, work) {
    await assert.rejects(inRollback(work), (error) => {
      const detail = `${error?.message ?? ""} ${JSON.stringify(error?.meta ?? {})}`;
      assert.ok(detail.includes(constraint), `expected violation of ${constraint}, got: ${detail.slice(0, 400)}`);
      return true;
    });
  }

  // Like expectRejected, but on its own short-lived client, so an expected
  // constraint error cannot affect the shared client used by other tests.
  // (On the pglite-socket stand-in, consecutive constraint errors on one
  // client desynchronize the connection; real PostgreSQL is unaffected.)
  async function expectRejectedFresh(constraint, work) {
    const client = await createPrismaClient(url);
    try {
      await assert.rejects(
        client.$transaction(async (tx) => {
          await work(tx);
          throw new Rollback();
        }, { timeout: 15000 }),
        (error) => {
          const detail = `${error?.message ?? ""} ${JSON.stringify(error?.meta ?? {})}`;
          assert.ok(!(error instanceof Rollback), `expected violation of ${constraint}, but the write succeeded`);
          assert.ok(detail.includes(constraint), `expected violation of ${constraint}, got: ${detail.slice(0, 400)}`);
          return true;
        },
      );
    } finally {
      await client.$disconnect();
    }
  }

  async function fixtures(tx) {
    const tag = randomUUID().slice(0, 8);
    const agency = await tx.agency.create({ data: { code: `T-${tag}`, name: `Test agency ${tag}`, isFictional: true } });
    const otherAgency = await tx.agency.create({ data: { code: `U-${tag}`, name: `Other test agency ${tag}`, isFictional: true } });
    const facility = await tx.facility.create({ data: { agencyId: agency.id, code: `F-${tag}`, name: "Test facility", city: "Flagstaff", state: "AZ", isFictional: true } });
    const staff = await tx.account.create({ data: { displayName: "Test staff", category: "PROFESSIONAL", organizationalEmail: `staff-${tag}@fictional-demo.example`, isFictional: true } });
    const participant = await tx.account.create({ data: { displayName: "Test participant", category: "PARTICIPANT", issuingAgencyId: agency.id, docNumber: `00${tag}`, isFictional: true } });
    const organization = await tx.organization.create({ data: { legalName: `Test organization ${tag}`, isFictional: true } });
    const program = await tx.program.create({ data: { organizationId: organization.id, name: "Test program", category: "TRANSITIONAL_HOUSING" } });
    const location = await tx.location.create({ data: { city: "Bullhead City", state: "AZ", isFictional: true } });
    const programLocation = await tx.programLocation.create({ data: { programId: program.id, locationId: location.id } });
    return { tag, agency, otherAgency, facility, staff, participant, organization, program, location, programLocation };
  }

  function publishedListing(f, overrides = {}) {
    const at = new Date("2026-11-19T17:00:00.000Z");
    return {
      programLocationId: f.programLocation.id,
      versionNumber: 1,
      listingType: "RESEARCH",
      status: "PUBLISHED",
      reviewedById: f.staff.id,
      reviewedAt: at,
      publishedById: f.staff.id,
      publishedAt: at,
      lastValidConfirmationAt: at,
      ...overrides,
    };
  }

  describe("participant identity", () => {
    it("stores DOC numbers as text, preserving leading zeros and letters", async () => {
      await inRollback(async (tx, f) => {
        const created = await tx.account.create({ data: { displayName: "Leading zeros", category: "PARTICIPANT", issuingAgencyId: f.agency.id, docNumber: "000123A", isFictional: true } });
        const found = await tx.account.findUnique({ where: { issuingAgencyId_docNumber: { issuingAgencyId: f.agency.id, docNumber: "000123A" } } });
        assert.equal(found.id, created.id);
        assert.equal(found.docNumber, "000123A");
      });
    });

    it("requires an issuing agency and DOC number for participants", async () => {
      await expectRejected("accounts_identity_by_category_check", (tx) =>
        tx.account.create({ data: { displayName: "No DOC", category: "PARTICIPANT", isFictional: true } }),
      );
    });

    it("keeps agency + DOC number unique, but allows the same number at another agency", async () => {
      await expectRejected("issuing_agency_id", (tx, f) =>
        tx.account.create({ data: { displayName: "Duplicate", category: "PARTICIPANT", issuingAgencyId: f.agency.id, docNumber: f.participant.docNumber, isFictional: true } }),
      );
      await inRollback(async (tx, f) => {
        const other = await tx.account.create({ data: { displayName: "Other agency", category: "PARTICIPANT", issuingAgencyId: f.otherAgency.id, docNumber: f.participant.docNumber, isFictional: true } });
        assert.equal(other.docNumber, f.participant.docNumber);
      });
    });

    it("does not give professional accounts a DOC identity", async () => {
      await expectRejected("accounts_identity_by_category_check", (tx, f) =>
        tx.account.create({ data: { displayName: "Staff with DOC", category: "PROFESSIONAL", issuingAgencyId: f.agency.id, docNumber: "12345", isFictional: true } }),
      );
    });

    it("allows only one participant profile per participant account, and none for staff", async () => {
      await expectRejected("participant_profiles_account_id_account_category_fkey", (tx, f) =>
        tx.participantProfile.create({ data: { accountId: f.staff.id, currentFacilityId: f.facility.id } }),
      );
      await expectRejected("account_id", async (tx, f) => {
        await tx.participantProfile.create({ data: { accountId: f.participant.id, currentFacilityId: f.facility.id } });
        await tx.participantProfile.create({ data: { accountId: f.participant.id, currentFacilityId: f.facility.id } });
      });
    });
  });

  describe("scoped access assignments", () => {
    it("accepts valid role and scope combinations", async () => {
      await inRollback(async (tx, f) => {
        await tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id } });
        await tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "INTAKE_STAFF", scopeType: "PROGRAM", programId: f.program.id } });
        await tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "PROVIDER_MANAGER", scopeType: "ORGANIZATION", organizationId: f.organization.id } });
        await tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "DESIGNATED_REVIEWER", scopeType: "PLATFORM" } });
        assert.equal(await tx.accessAssignment.count({ where: { accountId: f.staff.id } }), 4);
      });
    });

    it("never grants a role to a participant account", async () => {
      await expectRejected("access_assignments_account_id_account_category_fkey", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.participant.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id } }),
      );
      await expectRejected("access_assignments_professional_account_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.participant.id, accountCategory: "PARTICIPANT", permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id } }),
      );
    });

    it("rejects invalid permission group and scope combinations", async () => {
      await expectRejected("access_assignments_group_scope_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "PLATFORM" } }),
      );
      await expectRejected("access_assignments_group_scope_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "PROVIDER_MANAGER", scopeType: "FACILITY", facilityId: f.facility.id } }),
      );
      await expectRejected("access_assignments_group_scope_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "ADMINISTRATOR", scopeType: "ORGANIZATION", organizationId: f.organization.id } }),
      );
    });

    it("requires exactly the scope reference that matches the scope type", async () => {
      await expectRejected("access_assignments_scope_reference_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY" } }),
      );
      await expectRejected("access_assignments_scope_reference_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id, organizationId: f.organization.id } }),
      );
      await expectRejected("access_assignments_scope_reference_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "DESIGNATED_REVIEWER", scopeType: "PLATFORM", facilityId: f.facility.id } }),
      );
    });

    it("records who and when for active, suspended and revoked assignments", async () => {
      await expectRejected("access_assignments_status_dates_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id, status: "ACTIVE" } }),
      );
      await expectRejected("access_assignments_status_dates_check", (tx, f) =>
        tx.accessAssignment.create({ data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id, status: "REVOKED" } }),
      );
    });

    it("requires a granting account, except for the first administrator via the setup command", async () => {
      const coiii = (f, extra) => ({ accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id, status: "ACTIVE", grantedAt: new Date(), ...extra });
      await expectRejected("access_assignments_grant_attribution_check", (tx, f) => tx.accessAssignment.create({ data: coiii(f, { grantSource: "ACCOUNT" }) }));
      await expectRejected("access_assignments_grant_attribution_check", (tx, f) => tx.accessAssignment.create({ data: coiii(f, { grantSource: "SETUP_COMMAND" }) }));
      await expectRejected("access_assignments_no_self_grant_check", (tx, f) => tx.accessAssignment.create({ data: coiii(f, { grantSource: "ACCOUNT", grantedById: f.staff.id }) }));
      await inRollback(async (tx, f) => {
        const supervisor = await tx.account.create({ data: { displayName: "Test supervisor", category: "PROFESSIONAL", organizationalEmail: `supervisor-${f.tag}@fictional-demo.example`, isFictional: true } });
        await tx.accessAssignment.create({ data: coiii(f, { grantSource: "ACCOUNT", grantedById: supervisor.id }) });
      });
    });

    it("allows only one setup-command administrator grant across all records", async () => {
      const setupAdmin = (accountId) => ({ accountId, permissionGroup: "ADMINISTRATOR", scopeType: "PLATFORM", status: "ACTIVE", grantedAt: new Date(), grantSource: "SETUP_COMMAND" });
      // Works whether or not the database already holds a bootstrap grant.
      await expectRejected("access_assignments_one_setup_command_grant", async (tx, f) => {
        if ((await tx.accessAssignment.count({ where: { grantSource: "SETUP_COMMAND" } })) === 0) {
          await tx.accessAssignment.create({ data: setupAdmin(f.staff.id) });
        }
        const second = await tx.account.create({ data: { displayName: "Second admin", category: "PROFESSIONAL", organizationalEmail: `admin2-${f.tag}@fictional-demo.example`, isFictional: true } });
        await tx.accessAssignment.create({ data: setupAdmin(second.id) });
      });
    });

    it("records actor, time and reason for suspensions and revocations", async () => {
      const grantedCoiii = async (tx, f) => {
        const grantor = await tx.account.create({ data: { displayName: "Test grantor", category: "PROFESSIONAL", organizationalEmail: `grantor-${f.tag}@fictional-demo.example`, isFictional: true } });
        return { grantor, data: { accountId: f.staff.id, permissionGroup: "COIII", scopeType: "FACILITY", facilityId: f.facility.id, grantedAt: new Date(), grantSource: "ACCOUNT", grantedById: grantor.id } };
      };
      await expectRejected("access_assignments_suspension_record_check", async (tx, f) => {
        const { data } = await grantedCoiii(tx, f);
        await tx.accessAssignment.create({ data: { ...data, status: "SUSPENDED", suspendedAt: new Date() } });
      });
      await expectRejected("access_assignments_revocation_record_check", async (tx, f) => {
        const { grantor, data } = await grantedCoiii(tx, f);
        await tx.accessAssignment.create({ data: { ...data, status: "REVOKED", revokedAt: new Date(), revokedById: grantor.id, revocationReason: "  " } });
      });
      await inRollback(async (tx, f) => {
        const { grantor, data } = await grantedCoiii(tx, f);
        await tx.accessAssignment.create({ data: { ...data, status: "REVOKED", revokedAt: new Date(), revokedById: grantor.id, revocationReason: "Fictional reassignment" } });
      });
    });
  });

  describe("search catalog", () => {
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const byId = (a, b) => (a.listingVersionId < b.listingVersionId ? -1 : 1);
    // Controlled clock: the fixtures were confirmed Nov 19, 2026 17:00 UTC.
    const DAY = 24 * 60 * 60 * 1000;
    const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
    const EXPIRY = new Date(CONFIRMED.getTime() + 60 * DAY);
    const NOW = DEMO_AS_OF;

    it("returns exactly the published listings the demo catalog serves", async () => {
      const demo = [...(await createDemoCatalog().listPublished())].sort(byId);
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId)).sort(byId);
        assert.deepEqual(fromDatabase, demo);
        const place = createPlaceIndex().lookup("86442").point;
        const criteria = { place, placeInput: "86442", radiusMiles: 10, maxWeeklyCents: 21000, includeUnknownCost: false };
        const names = (listings) => searchListings(listings, criteria, { now: NOW }).results.map((r) => r.listing.programName);
        assert.deepEqual(names(fromDatabase), names(demo));
      });
    });

    it("applies the day-60 cutoff in the database query, for provider and research listings", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fixturesAt = async (now) =>
          (await createDatabaseCatalog(async () => tx, { clock: () => now }).listPublished()).filter((l) => fixtureVersionIds.has(l.listingVersionId));
        const before = await fixturesAt(new Date(EXPIRY.getTime() - 1));
        assert.equal(before.length, 4);
        assert.deepEqual([...new Set(before.map((l) => l.listingType))].sort(), ["PROVIDER_MANAGED", "RESEARCH"]);
        assert.deepEqual(await fixturesAt(EXPIRY), [], "the query itself excludes listings at day 60");
        assert.deepEqual(await fixturesAt(new Date(EXPIRY.getTime() + DAY)), []);

        // A fresh confirmation restarts that listing's clock.
        await tx.listingVersion.update({ where: { id: seedData.listingVersions.find((v) => v.programLocationId === seedData.ids.programLocations.riverbend).id }, data: { lastValidConfirmationAt: new Date(CONFIRMED.getTime() + 10 * DAY) } });
        assert.deepEqual((await fixturesAt(EXPIRY)).map((l) => l.programName), ["Riverbend Transition House"]);
      });
    });

    it("never returns draft or non-Arizona listings from the database", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const reviewer = seedData.ids.accounts.reviewer;
        const at = new Date("2026-11-19T17:00:00.000Z");
        await tx.listingVersion.create({ data: { programLocationId: seedData.ids.programLocations.canyon, versionNumber: 3, listingType: "PROVIDER_MANAGED", status: "DRAFT" } });
        const nevada = await tx.location.create({ data: { city: "Laughlin", state: "NV", publicLatitude: "35.167800", publicLongitude: "-114.573000", coordinatePrecision: "GENERALIZED", isFictional: true } });
        const pl = await tx.programLocation.create({ data: { programId: seedData.ids.programs.mesa, locationId: nevada.id } });
        const nevadaVersion = await tx.listingVersion.create({ data: { programLocationId: pl.id, versionNumber: 1, listingType: "RESEARCH", status: "PUBLISHED", reviewedById: reviewer, reviewedAt: at, publishedById: reviewer, publishedAt: at, lastValidConfirmationAt: at } });
        const listings = await createDatabaseCatalog(async () => tx).listPublished({ now: NOW });
        assert.ok(listings.every((l) => l.status === "PUBLISHED" && l.state === "AZ"));
        assert.ok(!listings.some((l) => l.listingVersionId === nevadaVersion.id));
        assert.equal(listings.filter((l) => l.programLocationId === seedData.ids.programLocations.canyon).length, 1);
      });
    });
  });

  describe("program profiles", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const CONFIRMED = new Date("2026-11-19T17:00:00.000Z");
    const EXPIRY = new Date(CONFIRMED.getTime() + 60 * DAY);
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;

    it("returns exactly the profiles the demo catalog serves, facts and evidence included", async () => {
      const demo = createDemoCatalog();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const database = createDatabaseCatalog(async () => tx);
        for (const id of Object.values(pls)) {
          assert.deepEqual(await database.getProfile(id, { now: NOW }), await demo.getProfile(id), id);
        }
        const mesa = await database.getProfile(pls.mesa, { now: NOW });
        assert.equal(mesa.evidence[0].excerpt, "Fictional excerpt: transitional residence offering employment referrals.");
        assert.equal(mesa.facts.PHONE_USE.state, "UNKNOWN");
      });
    });

    it("applies the day-60 cutoff to direct profile lookups, for provider and research listings", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const at = (now) => createDatabaseCatalog(async () => tx, { clock: () => now });
        for (const id of Object.values(pls)) {
          assert.ok(await at(new Date(EXPIRY.getTime() - 1)).getProfile(id), `${id} one millisecond before day 60`);
          assert.equal(await at(EXPIRY).getProfile(id), null, `${id} at day 60: the query itself excludes it`);
        }
      });
    });

    it("never returns a profile for draft-only, superseded-only or non-Arizona program-locations", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const reviewer = seedData.ids.accounts.reviewer;
        const at = new Date("2026-11-19T17:00:00.000Z");
        const reviewed = { reviewedById: reviewer, reviewedAt: at, publishedById: reviewer, publishedAt: at, lastValidConfirmationAt: at };
        const draftOnly = await tx.programLocation.create({ data: { programId: seedData.ids.programs.mesa, locationId: seedData.ids.locations.canyon } });
        await tx.listingVersion.create({ data: { programLocationId: draftOnly.id, versionNumber: 1, listingType: "RESEARCH", status: "DRAFT" } });
        const supersededOnly = await tx.programLocation.create({ data: { programId: seedData.ids.programs.mesa, locationId: seedData.ids.locations.riverbend } });
        await tx.listingVersion.create({ data: { programLocationId: supersededOnly.id, versionNumber: 1, listingType: "RESEARCH", status: "SUPERSEDED", ...reviewed } });
        const nevada = await tx.location.create({ data: { city: "Laughlin", state: "NV", publicLatitude: "35.167800", publicLongitude: "-114.573000", coordinatePrecision: "GENERALIZED", isFictional: true } });
        const nevadaPl = await tx.programLocation.create({ data: { programId: seedData.ids.programs.mesa, locationId: nevada.id } });
        await tx.listingVersion.create({ data: { programLocationId: nevadaPl.id, versionNumber: 1, listingType: "RESEARCH", status: "PUBLISHED", ...reviewed } });
        const catalog = createDatabaseCatalog(async () => tx);
        for (const id of [draftOnly.id, supersededOnly.id, nevadaPl.id]) assert.equal(await catalog.getProfile(id, { now: NOW }), null, id);
      });
    });

    it("selects only displayable excerpts, and only this version's facts and evidence", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const canyonPublished = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "PUBLISHED");
        const canyonOld = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        const internal = await tx.sourceEvidence.create({ data: { listingVersionId: canyonPublished.id, fieldKey: "summary", sourceType: "PROVIDER_CONFIRMATION", confirmedAt: CONFIRMED, excerpt: "Internal fictional note: not for display" } });
        await tx.sourceEvidence.create({ data: { listingVersionId: canyonOld.id, fieldKey: "summary", sourceType: "PROVIDER_CONFIRMATION", confirmedAt: CONFIRMED, excerpt: "Old displayable fictional excerpt", excerptDisplayable: true } });
        await tx.listingFact.create({ data: { listingVersionId: canyonOld.id, factKey: "PHONE_USE", state: "CONFIRMED", statement: "Old phone rule from the superseded version" } });
        const canyon = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        const text = JSON.stringify(canyon);
        assert.ok(canyon.evidence.some((e) => e.id === internal.id && e.excerpt === null), "the internal record is listed without its excerpt");
        for (const forbidden of ["Internal fictional note", "Old displayable fictional excerpt", "Old phone rule"]) assert.ok(!text.includes(forbidden), forbidden);
        assert.equal(canyon.facts.PHONE_USE.state, "UNKNOWN");
        const riverbend = await createDatabaseCatalog(async () => tx).getProfile(pls.riverbend, { now: NOW });
        assert.ok(!JSON.stringify(riverbend).includes("weekly program fee"), "the seeded internal excerpt stays in the database");
      });
    });

    it("orders by the recorded review and expires by the last confirmation when the two disagree", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const versionOf = (id) => seedData.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED").id;
        // Riverbend: reviewed long ago, kept current by a recent confirmation.
        await tx.listingVersion.update({ where: { id: versionOf(pls.riverbend) }, data: { reviewedAt: new Date("2026-09-01T17:00:00.000Z"), lastValidConfirmationAt: new Date("2026-11-22T17:00:00.000Z") } });
        // Canyon: reviewed recently, but its last confirmation is past day 60.
        await tx.listingVersion.update({ where: { id: versionOf(pls.canyon) }, data: { reviewedAt: new Date("2026-11-23T17:00:00.000Z"), lastValidConfirmationAt: new Date("2026-09-20T17:00:00.000Z") } });
        const catalog = createDatabaseCatalog(async () => tx);
        const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
        const listings = (await catalog.listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));
        assert.ok(!listings.some((l) => l.programLocationId === pls.canyon), "a recent review cannot keep a listing whose confirmation expired");
        const reviewed = searchListings(listings, { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, sortChoice: "reviewed" }, { now: NOW });
        assert.deepEqual(reviewed.results.map((r) => r.listing.programName), ["Mesa Grove House", "Desert Crossing Living", "Riverbend Transition House"], "Nov 19, Nov 5, then Sep 1 reviews");
        assert.equal(await catalog.getProfile(pls.canyon, { now: NOW }), null);
        const riverbend = await catalog.getProfile(pls.riverbend, { now: NOW });
        assert.equal(riverbend.listing.reviewedAt.toISOString(), "2026-09-01T17:00:00.000Z");
        assert.equal(riverbend.listing.lastValidConfirmationAt.toISOString(), "2026-11-22T17:00:00.000Z");
      });
    });

    it("requires a visible statement for stated facts and none for unknown ones", async () => {
      const version = seedData.listingVersions.find((v) => v.programLocationId === pls.mesa).id;
      const rejected = [
        ["UNKNOWN", "Phones allowed"],
        ["UNKNOWN", ""],
        ["CONFIRMED", undefined],
        ["CONFIRMED", "\t\n"],
        ["CONDITIONAL", "\r\n\t \n"],
        ["CONFIRMED", "\u00a0\u3000"],
      ];
      for (const [state, statement] of rejected) {
        await expectRejectedFresh("listing_facts_statement_check", async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingFact.create({ data: { listingVersionId: version, factKey: "PHONE_USE", state, statement } });
        });
      }
    });
  });

  describe("typed waiting periods", () => {
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const limits = (overrides = {}) => ({ WORK_START: null, PERSONAL_OUTINGS: null, VISITORS: null, PHONE_USE: null, ...overrides });
    const base = { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: limits(), includeUnknownWaits: false, acceptingOnly: false, sortChoice: null };
    const CASES = [
      ["visitors within 7 days", { maxWaitDays: limits({ VISITORS: 7 }) }],
      ["visitors within 14 days", { maxWaitDays: limits({ VISITORS: 14 }) }],
      ["visitors within 7 days, unconfirmed included", { maxWaitDays: limits({ VISITORS: 7 }), includeUnknownWaits: true }],
      ["work immediately", { maxWaitDays: limits({ WORK_START: 0 }) }],
      ["phone use within 90 days", { maxWaitDays: limits({ PHONE_USE: 90 }) }],
      ["accepting applications only", { acceptingOnly: true }],
    ];

    it("loads the same typed waits and gives the same filter results as the demo catalog", async () => {
      const demo = await createDemoCatalog().listPublished();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));
        const waits = (listings) => Object.fromEntries(listings.map((l) => [l.programName, l.waits]));
        assert.deepEqual(waits(fromDatabase), waits(demo));
        const names = (listings, criteria) => searchListings(listings, { ...base, ...criteria }, { now: NOW }).results.map((r) => [r.listing.programName, r.unconfirmedWaits]);
        for (const [label, criteria] of CASES) assert.deepEqual(names(fromDatabase, criteria), names(demo, criteria), label);
        assert.deepEqual(names(fromDatabase, CASES[0][1]).map(([n]) => n), ["Canyon Path Residence"]);
        assert.deepEqual(names(fromDatabase, CASES[1][1]).map(([n]) => n), ["Canyon Path Residence", "Riverbend Transition House"]);
      });
    });

    it("stores, reads and matches confirmed waits past one year, up to the integer limit", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const mesaVersion = seedData.listingVersions.find((v) => v.programLocationId === pls.mesa).id;
        await tx.listingWaitPeriod.create({ data: { listingVersionId: mesaVersion, activity: "VISITORS", state: "CONFIRMED", days: 366 } });
        await tx.listingWaitPeriod.create({ data: { listingVersionId: mesaVersion, activity: "PHONE_USE", state: "CONFIRMED", days: 2147483647 } });
        const listings = (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));
        const mesa = listings.find((l) => l.programLocationId === pls.mesa);
        assert.deepEqual(mesa.waits.VISITORS, { state: "CONFIRMED", days: 366, note: null });
        assert.deepEqual(mesa.waits.PHONE_USE, { state: "CONFIRMED", days: 2147483647, note: null });
        const names = (criteria) => searchListings(listings, { ...base, ...criteria }, { now: NOW }).results.map((r) => r.listing.programName);
        assert.ok(!names({ maxWaitDays: limits({ VISITORS: 365 }) }).includes("Mesa Grove House"), "over a 365-day limit");
        assert.ok(names({ maxWaitDays: limits({ VISITORS: 366 }) }).includes("Mesa Grove House"), "at a 366-day limit");
        assert.deepEqual(names({ maxWaitDays: limits({ PHONE_USE: 2147483646 }) }), []);
        assert.deepEqual(names({ maxWaitDays: limits({ PHONE_USE: 2147483647 }) }), ["Mesa Grove House"]);
      });
    });

    it("uses only the displayed version's typed waits", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const superseded = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        await tx.listingWaitPeriod.create({ data: { listingVersionId: superseded.id, activity: "PHONE_USE", state: "CONFIRMED", days: 0 } });
        const canyon = (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).find((l) => l.programLocationId === pls.canyon);
        assert.equal(canyon.waits.PHONE_USE.state, "UNKNOWN");
        assert.equal(canyon.waits.VISITORS.days, 7);
        const profile = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        assert.deepEqual(profile.listing.waits, canyon.waits, "the profile carries the same typed waits");
      });
    });

    it("enforces days only for confirmed waits and explanations for conditional or indefinite ones", async () => {
      const version = seedData.listingVersions.find((v) => v.programLocationId === pls.mesa).id;
      const rejected = [
        ["listing_wait_periods_days_check", { activity: "VISITORS", state: "CONFIRMED" }],
        ["listing_wait_periods_days_check", { activity: "VISITORS", state: "CONFIRMED", days: -1 }],
        ["listing_wait_periods_days_check", { activity: "VISITORS", state: "UNKNOWN", days: 7 }],
        ["listing_wait_periods_days_check", { activity: "VISITORS", state: "CONDITIONAL", days: 7, note: "By arrangement" }],
        ["listing_wait_periods_note_check", { activity: "VISITORS", state: "CONDITIONAL" }],
        ["listing_wait_periods_note_check", { activity: "PHONE_USE", state: "INDEFINITE", note: "\t\n" }],
        ["listing_wait_periods_note_check", { activity: "PHONE_USE", state: "UNKNOWN", note: "Source is silent" }],
      ];
      for (const [constraint, wait] of rejected) {
        await expectRejectedFresh(constraint, async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingWaitPeriod.create({ data: { listingVersionId: version, ...wait } });
        });
      }
    });
  });

  describe("typed family facts", () => {
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const versionOf = (id) => seedData.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED").id;
    const noFamily = { alone: false, under5: 0, age5to12: 0, age13to17: 0, partner: false, otherMembers: 0, CHILDCARE: false, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: false };
    const base = { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: { WORK_START: null, PERSONAL_OUTINGS: null, VISITORS: null, PHONE_USE: null }, includeUnknownWaits: false, acceptingOnly: false, family: noFamily, includeUnknownFamily: false, sortChoice: null };
    const withFamily = (family, extra = {}) => ({ ...base, family: { ...noFamily, ...family }, ...extra });
    const results = (listings, criteria) => searchListings(listings, criteria, { now: NOW }).results.map((r) => [r.listing.programName, r.unconfirmedFamily]);
    const fixtures = async (tx) => (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));

    it("loads the same family facts and gives the same filter results as the demo catalog", async () => {
      const demo = await createDemoCatalog().listPublished();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = await fixtures(tx);
        const family = (listings) => Object.fromEntries(listings.map((l) => [l.programName, l.family]));
        assert.deepEqual(family(fromDatabase), family(demo));
        for (const [label, criteria] of [
          ["just me", withFamily({ alone: true })],
          ["a child under 5", withFamily({ under5: 1 })],
          ["a child under 5, unconfirmed included", withFamily({ under5: 1 }, { includeUnknownFamily: true })],
          ["a partner and childcare, unconfirmed included", withFamily({ partner: true, CHILDCARE: true }, { includeUnknownFamily: true })],
        ]) {
          assert.deepEqual(results(fromDatabase, criteria), results(demo, criteria), label);
        }
        assert.ok(!results(fromDatabase, withFamily({ under5: 1 }, { includeUnknownFamily: true })).some(([name]) => name === "Canyon Path Residence"), "Canyon Path's confirmed no is never included");
      });
    });

    it("stores and matches a confirmed whole-household fact within its number and age limits (fictional test rows)", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const riverbend = versionOf(pls.riverbend);
        await tx.listingFamilyFact.createMany({
          data: [
            { listingVersionId: riverbend, topic: "CHILDREN", state: "AVAILABLE", maxCount: 3, minAgeYears: 0, maxAgeYears: 12 },
            { listingVersionId: riverbend, topic: "PARTNER", state: "AVAILABLE" },
            { listingVersionId: riverbend, topic: "OTHER_MEMBERS", state: "AVAILABLE", maxCount: 1 },
            { listingVersionId: riverbend, topic: "CHILDCARE", state: "AVAILABLE", note: "Fictional test row." },
            { listingVersionId: riverbend, topic: "PARENTING_SUPPORT", state: "AVAILABLE" },
            { listingVersionId: riverbend, topic: "REUNIFICATION_SUPPORT", state: "AVAILABLE" },
          ],
        });
        const listings = await fixtures(tx);
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.riverbend).family.CHILDREN, { state: "AVAILABLE", maxCount: 3, minAgeYears: 0, maxAgeYears: 12, note: null });
        const whole = { under5: 1, age5to12: 2, partner: true, otherMembers: 1, CHILDCARE: true, PARENTING_SUPPORT: true, REUNIFICATION_SUPPORT: true };
        assert.deepEqual(results(listings, withFamily(whole)), [], "separate permissions alone do not confirm one household");
        assert.deepEqual(results(listings, withFamily(whole, { includeUnknownFamily: true })).find(([name]) => name === "Riverbend Transition House"), ["Riverbend Transition House", ["COMBINED_HOUSEHOLD"]]);
        await tx.listingFamilyFact.create({ data: { listingVersionId: riverbend, topic: "COMBINED_HOUSEHOLD", state: "AVAILABLE", maxCount: 5 } });
        const combined = await fixtures(tx);
        assert.deepEqual(combined.find((l) => l.programLocationId === pls.riverbend).family.COMBINED_HOUSEHOLD, { state: "AVAILABLE", maxCount: 5, minAgeYears: null, maxAgeYears: null, note: null });
        assert.deepEqual(results(combined, withFamily(whole)), [["Riverbend Transition House", []]], "5 people within the shared limit of 5");
        assert.deepEqual(results(combined, withFamily({ ...whole, age5to12: 3 })), [], "4 children over the limit of 3");
        assert.deepEqual(results(combined, withFamily({ age13to17: 1 })), [], "a teenager outside the 0-to-12 range");
        assert.deepEqual(results(combined, withFamily({ otherMembers: 2 })), [], "2 others over the limit of 1");
      });
    });

    it("treats a partly covered age band as unconfirmed and stores the largest database count (fictional test rows)", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        await tx.listingFamilyFact.createMany({
          data: [
            { listingVersionId: versionOf(pls.desert), topic: "CHILDREN", state: "AVAILABLE", maxCount: 2, minAgeYears: 1, maxAgeYears: 12 },
            { listingVersionId: versionOf(pls.desert), topic: "OTHER_MEMBERS", state: "AVAILABLE", maxCount: 2_147_483_647 },
            { listingVersionId: versionOf(pls.riverbend), topic: "COMBINED_HOUSEHOLD", state: "NOT_AVAILABLE", note: "Fictional test row." },
            { listingVersionId: versionOf(pls.riverbend), topic: "CHILDREN", state: "AVAILABLE", maxCount: 2, minAgeYears: 0, maxAgeYears: 17 },
            { listingVersionId: versionOf(pls.riverbend), topic: "PARTNER", state: "AVAILABLE" },
          ],
        });
        const listings = await fixtures(tx);
        const named = (criteria) => results(listings, criteria).filter(([name]) => name !== "Mesa Grove House");
        assert.deepEqual(named(withFamily({ under5: 1 })), [["Riverbend Transition House", []]], "under 5 against ages 1 to 12, box off");
        assert.deepEqual(named(withFamily({ under5: 1 }, { includeUnknownFamily: true })), [["Desert Crossing Living", ["CHILDREN"]], ["Riverbend Transition House", []]], "box on: flagged, not confirmed (no place given, so A to Z)");
        assert.deepEqual(named(withFamily({ age5to12: 1 })), [["Desert Crossing Living", []], ["Riverbend Transition House", []]], "5 to 12 is fully inside 1 to 12");
        assert.deepEqual(named(withFamily({ age13to17: 1 }, { includeUnknownFamily: true })), [["Riverbend Transition House", []]], "13 to 17 is outside 1 to 12");
        assert.deepEqual(named(withFamily({ age5to12: 1 })).map(([name]) => name), ["Desert Crossing Living", "Riverbend Transition House"], "a child alone fits Riverbend");
        assert.deepEqual(named(withFamily({ age5to12: 1, partner: true }, { includeUnknownFamily: true })), [["Desert Crossing Living", ["PARTNER", "COMBINED_HOUSEHOLD"]]], "Riverbend's mutually exclusive arrangements always exclude a child plus a partner; Desert's are unconfirmed");
        assert.equal(listings.find((l) => l.programLocationId === pls.desert).family.OTHER_MEMBERS.maxCount, 2_147_483_647);
        assert.deepEqual(named(withFamily({ otherMembers: 2_147_483_647 })), [["Desert Crossing Living", []]]);
      });
    });

    it("uses only the displayed version's family facts", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const superseded = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        await tx.listingFamilyFact.create({ data: { listingVersionId: superseded.id, topic: "CHILDCARE", state: "AVAILABLE" } });
        const canyon = (await fixtures(tx)).find((l) => l.programLocationId === pls.canyon);
        assert.equal(canyon.family.CHILDCARE.state, "UNKNOWN");
        assert.equal(canyon.family.CHILDREN.state, "NOT_AVAILABLE");
        const profile = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        assert.deepEqual(profile.listing.family, canyon.family, "the profile carries the same typed family facts");
      });
    });

    it("enforces stated limits for confirmed household facts and explanations for conditional ones", async () => {
      const version = versionOf(pls.mesa);
      const rejected = [
        ["listing_family_facts_limits_check", { topic: "PARTNER", state: "AVAILABLE", maxCount: 1 }],
        ["listing_family_facts_limits_check", { topic: "OTHER_MEMBERS", state: "AVAILABLE" }],
        ["listing_family_facts_limits_check", { topic: "COMBINED_HOUSEHOLD", state: "AVAILABLE", maxCount: 1 }],
        ["listing_family_facts_limits_check", { topic: "COMBINED_HOUSEHOLD", state: "NOT_AVAILABLE", maxCount: 3 }],
        ["listing_family_facts_limits_check", { topic: "CHILDCARE", state: "AVAILABLE", minAgeYears: 0, maxAgeYears: 5 }],
        ["listing_family_facts_note_check", { topic: "PARTNER", state: "CONDITIONAL" }],
        ["listing_family_facts_note_check", { topic: "CHILDCARE", state: "CONDITIONAL", note: "\t\n" }],
        ["listing_family_facts_note_check", { topic: "PARENTING_SUPPORT", state: "UNKNOWN", note: "Source is silent" }],
      ];
      for (const [constraint, row] of rejected) {
        await expectRejectedFresh(constraint, async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingFamilyFact.create({ data: { listingVersionId: version, ...row } });
        });
      }
      // Mesa Grove already holds an UNKNOWN children row, so the children checks use Riverbend.
      for (const row of [{ maxCount: 3 }, { maxCount: 3, minAgeYears: 0, maxAgeYears: 18 }, { maxCount: 0, minAgeYears: 0, maxAgeYears: 12 }]) {
        await expectRejectedFresh("listing_family_facts_limits_check", async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingFamilyFact.create({ data: { listingVersionId: versionOf(pls.riverbend), topic: "CHILDREN", state: "AVAILABLE", ...row } });
        });
      }
    });
  });

  describe("typed employment facts", () => {
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const versionOf = (id) => seedData.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED").id;
    const noEmployment = { ENTRY_WITHOUT_JOB: false, SHIFT_EVENING: false, SHIFT_OVERNIGHT: false, SHIFT_WEEKEND: false, SHIFT_VARIABLE: false, EMPLOYMENT_ASSISTANCE: false, JOB_TRAINING: false };
    const noFamily = { alone: false, under5: 0, age5to12: 0, age13to17: 0, partner: false, otherMembers: 0, CHILDCARE: false, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: false };
    const base = { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: { WORK_START: null, PERSONAL_OUTINGS: null, VISITORS: null, PHONE_USE: null }, includeUnknownWaits: false, acceptingOnly: false, family: noFamily, includeUnknownFamily: false, employment: noEmployment, includeUnknownEmployment: false, sortChoice: null };
    const withEmployment = (employment, extra = {}) => ({ ...base, employment: { ...noEmployment, ...employment }, ...extra });
    const results = (listings, criteria) => searchListings(listings, criteria, { now: NOW }).results.map((r) => [r.listing.programName, r.unconfirmedEmployment, r.unconfirmedWaits]);
    const fixtures = async (tx) => (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));

    it("loads the same employment facts and gives the same filter results as the demo catalog", async () => {
      const demo = await createDemoCatalog().listPublished();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = await fixtures(tx);
        const employment = (listings) => Object.fromEntries(listings.map((l) => [l.programName, l.employment]));
        assert.deepEqual(employment(fromDatabase), employment(demo));
        for (const [label, criteria] of [
          ["overnight shifts", withEmployment({ SHIFT_OVERNIGHT: true })],
          ["overnight shifts, unconfirmed included", withEmployment({ SHIFT_OVERNIGHT: true }, { includeUnknownEmployment: true })],
          ["immediate work and overnight shifts, unconfirmed included", withEmployment({ SHIFT_OVERNIGHT: true }, { includeUnknownEmployment: true, maxWaitDays: { ...base.maxWaitDays, WORK_START: 0 } })],
          ["employment assistance", withEmployment({ EMPLOYMENT_ASSISTANCE: true })],
          ["assistance and training, unconfirmed included", withEmployment({ EMPLOYMENT_ASSISTANCE: true, JOB_TRAINING: true }, { includeUnknownEmployment: true })],
        ]) {
          assert.deepEqual(results(fromDatabase, criteria), results(demo, criteria), label);
        }
        const desert = fromDatabase.find((l) => l.programName === "Desert Crossing Living");
        assert.deepEqual(desert.employment.SHIFT_OVERNIGHT, { state: "CONDITIONAL", note: "Overnight shifts require staff approval." });
        assert.deepEqual(results(fromDatabase, withEmployment({ SHIFT_OVERNIGHT: true }, { includeUnknownEmployment: true, maxWaitDays: { ...base.maxWaitDays, WORK_START: 0 } })).find(([name]) => name === "Desert Crossing Living"), ["Desert Crossing Living", ["SHIFT_OVERNIGHT"], []], "immediate work confirmed, approval-only overnight work unconfirmed");
      });
    });

    it("stores and matches confirmed facts and refusals written through Prisma (fictional test rows)", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const riverbend = versionOf(pls.riverbend);
        const canyon = versionOf(pls.canyon);
        await tx.listingEmploymentFact.createMany({
          data: [
            { listingVersionId: riverbend, topic: "ENTRY_WITHOUT_JOB", state: "AVAILABLE" },
            { listingVersionId: riverbend, topic: "SHIFT_EVENING", state: "AVAILABLE" },
            { listingVersionId: riverbend, topic: "SHIFT_WEEKEND", state: "AVAILABLE", note: "Weekend shifts end by 10 p.m." },
            { listingVersionId: riverbend, topic: "SHIFT_OVERNIGHT", state: "NOT_AVAILABLE" },
            { listingVersionId: riverbend, topic: "JOB_TRAINING", state: "NOT_AVAILABLE" },
            { listingVersionId: canyon, topic: "ENTRY_WITHOUT_JOB", state: "NOT_AVAILABLE", note: "A job offer is needed before the move-in date." },
            { listingVersionId: canyon, topic: "JOB_TRAINING", state: "AVAILABLE", note: "Forklift certificate course." },
          ],
        });
        const listings = await fixtures(tx);
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.riverbend).employment.SHIFT_WEEKEND, { state: "AVAILABLE", note: "Weekend shifts end by 10 p.m." });
        const names = (criteria) => results(listings, criteria).map(([name]) => name);
        // Entry requirements are independent of Work start timing.
        const immediate = { ...base.maxWaitDays, WORK_START: 0 };
        assert.deepEqual(names(withEmployment({}, { maxWaitDays: immediate })), ["Canyon Path Residence", "Desert Crossing Living"]);
        assert.deepEqual(names(withEmployment({ ENTRY_WITHOUT_JOB: true })), ["Riverbend Transition House"]);
        assert.deepEqual(names(withEmployment({ ENTRY_WITHOUT_JOB: true }, { maxWaitDays: immediate })), [], "no program confirms both");
        assert.deepEqual(names(withEmployment({ ENTRY_WITHOUT_JOB: true }, { maxWaitDays: immediate, includeUnknownEmployment: true })), ["Desert Crossing Living"], "Canyon Path's required job is never included");
        // Several required shifts; a refusal excludes even with unconfirmed included.
        assert.deepEqual(names(withEmployment({ SHIFT_EVENING: true, SHIFT_WEEKEND: true })), ["Riverbend Transition House"]);
        assert.deepEqual(names(withEmployment({ SHIFT_EVENING: true, SHIFT_OVERNIGHT: true }, { includeUnknownEmployment: true })), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
        // Assistance and training are separate.
        assert.deepEqual(names(withEmployment({ JOB_TRAINING: true })), ["Canyon Path Residence"]);
        assert.deepEqual(names(withEmployment({ EMPLOYMENT_ASSISTANCE: true })), ["Riverbend Transition House", "Mesa Grove House"].sort());
        assert.deepEqual(names(withEmployment({ EMPLOYMENT_ASSISTANCE: true, JOB_TRAINING: true })), []);
        assert.deepEqual(results(listings, withEmployment({ EMPLOYMENT_ASSISTANCE: true, JOB_TRAINING: true }, { includeUnknownEmployment: true })).find(([name]) => name === "Canyon Path Residence"), ["Canyon Path Residence", ["EMPLOYMENT_ASSISTANCE"], []]);
      });
    });

    it("uses only the displayed version's employment facts", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const superseded = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        await tx.listingEmploymentFact.create({ data: { listingVersionId: superseded.id, topic: "JOB_TRAINING", state: "AVAILABLE" } });
        const canyon = (await fixtures(tx)).find((l) => l.programLocationId === pls.canyon);
        assert.equal(canyon.employment.JOB_TRAINING.state, "UNKNOWN");
        const profile = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        assert.deepEqual(profile.listing.employment, canyon.employment, "the profile carries the same typed employment facts");
      });
    });

    it("requires a visible explanation for conditional facts and none for unknown ones", async () => {
      const version = versionOf(pls.canyon);
      const rejected = [
        { topic: "SHIFT_OVERNIGHT", state: "CONDITIONAL" },
        { topic: "SHIFT_EVENING", state: "CONDITIONAL", note: "\t\n" },
        { topic: "SHIFT_WEEKEND", state: "CONDITIONAL", note: "   " },
        { topic: "ENTRY_WITHOUT_JOB", state: "UNKNOWN", note: "Source is silent" },
        { topic: "JOB_TRAINING", state: "AVAILABLE", note: "" },
      ];
      for (const row of rejected) {
        await expectRejectedFresh("listing_employment_facts_note_check", async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingEmploymentFact.create({ data: { listingVersionId: version, ...row } });
        });
      }
      await expectRejectedFresh("listing_employment_facts_listing_version_id_topic_key", async (tx) => {
        await applyFixtures(tx, seedData);
        await tx.listingEmploymentFact.create({ data: { listingVersionId: versionOf(pls.desert), topic: "SHIFT_OVERNIGHT", state: "UNKNOWN" } });
      });
    });
  });

  describe("typed transportation facts", () => {
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const versionOf = (id) => seedData.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED").id;
    const noTransport = { WORK_RIDES: false, APPOINTMENT_RIDES: false, TRANSIT_PASS: false, NEARBY_TRANSIT: false };
    const noFamily = { alone: false, under5: 0, age5to12: 0, age13to17: 0, partner: false, otherMembers: 0, CHILDCARE: false, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: false };
    const base = { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: { WORK_START: null, PERSONAL_OUTINGS: null, VISITORS: null, PHONE_USE: null }, includeUnknownWaits: false, acceptingOnly: false, family: noFamily, includeUnknownFamily: false, transport: noTransport, includeUnknownTransport: false, sortChoice: null };
    const withTransport = (transport, extra = {}) => ({ ...base, transport: { ...noTransport, ...transport }, ...extra });
    const results = (listings, criteria) => searchListings(listings, criteria, { now: NOW }).results.map((r) => [r.listing.programName, r.unconfirmedTransport]);
    const fixtures = async (tx) => (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));

    it("loads the same transportation facts and gives the same filter results as the demo catalog", async () => {
      const demo = await createDemoCatalog().listPublished();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = await fixtures(tx);
        const transport = (listings) => Object.fromEntries(listings.map((l) => [l.programName, l.transport]));
        assert.deepEqual(transport(fromDatabase), transport(demo));
        for (const [label, criteria] of [
          ["work rides", withTransport({ WORK_RIDES: true })],
          ["appointment rides", withTransport({ APPOINTMENT_RIDES: true })],
          ["appointment rides, unconfirmed included", withTransport({ APPOINTMENT_RIDES: true }, { includeUnknownTransport: true })],
          ["nearby transit", withTransport({ NEARBY_TRANSIT: true })],
          ["nearby transit and a pass, unconfirmed included", withTransport({ NEARBY_TRANSIT: true, TRANSIT_PASS: true }, { includeUnknownTransport: true })],
        ]) {
          assert.deepEqual(results(fromDatabase, criteria), results(demo, criteria), label);
        }
        const desert = fromDatabase.find((l) => l.programName === "Desert Crossing Living");
        assert.deepEqual(desert.transport.WORK_RIDES, { state: "AVAILABLE", charge: { state: "CHARGED", cents: null, basis: null }, destinations: null, note: null }, "a paid ride with an unknown amount, read from the database");
        assert.deepEqual(results(fromDatabase, withTransport({ WORK_RIDES: true })), [["Desert Crossing Living", []]]);
        assert.deepEqual(results(fromDatabase, withTransport({ NEARBY_TRANSIT: true, TRANSIT_PASS: true }, { includeUnknownTransport: true })).find(([name]) => name === "Riverbend Transition House"), ["Riverbend Transition House", ["TRANSIT_PASS"]], "nearby transit leaves the pass unconfirmed");
      });
    });

    it("stores and matches passes, prices and combined requirements written through Prisma (fictional test rows)", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const riverbend = versionOf(pls.riverbend);
        const desert = versionOf(pls.desert);
        await tx.listingTransportFact.createMany({
          data: [
            { listingVersionId: riverbend, topic: "TRANSIT_PASS", state: "AVAILABLE", chargeState: "CHARGED", chargeCents: 2500, chargeBasis: "PER_MONTH", destinations: "Mohave County bus routes", note: "Pass issued after 30 days." },
            { listingVersionId: riverbend, topic: "WORK_RIDES", state: "NOT_AVAILABLE", note: "Residents use the bus." },
            { listingVersionId: desert, topic: "APPOINTMENT_RIDES", state: "AVAILABLE", chargeState: "NONE", destinations: "Medical offices in Fort Mohave" },
            { listingVersionId: desert, topic: "NEARBY_TRANSIT", state: "AVAILABLE" },
            { listingVersionId: desert, topic: "TRANSIT_PASS", state: "NOT_AVAILABLE" },
          ],
        });
        const listings = await fixtures(tx);
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.riverbend).transport.TRANSIT_PASS, { state: "AVAILABLE", charge: { state: "CHARGED", cents: 2500, basis: "PER_MONTH" }, destinations: "Mohave County bus routes", note: "Pass issued after 30 days." });
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.desert).transport.APPOINTMENT_RIDES.charge, { state: "NONE", cents: null, basis: null });
        const names = (criteria) => results(listings, criteria).map(([name]) => name);
        assert.deepEqual(names(withTransport({ TRANSIT_PASS: true })), ["Riverbend Transition House"]);
        assert.deepEqual(names(withTransport({ TRANSIT_PASS: true, NEARBY_TRANSIT: true })), ["Riverbend Transition House"], "a confirmed pass beside confirmed nearby transit");
        assert.deepEqual(names(withTransport({ WORK_RIDES: true, APPOINTMENT_RIDES: true, NEARBY_TRANSIT: true })), ["Desert Crossing Living"], "a combined requirement: only Desert Crossing confirms all three");
        assert.deepEqual(names(withTransport({ TRANSIT_PASS: true }, { includeUnknownTransport: true })), ["Canyon Path Residence", "Riverbend Transition House", "Mesa Grove House"].sort(), "Desert Crossing's confirmed refusal is never included");
        assert.deepEqual(names(withTransport({ WORK_RIDES: true, TRANSIT_PASS: true }, { includeUnknownTransport: true })), ["Canyon Path Residence", "Mesa Grove House"].sort(), "Riverbend has no work rides and Desert Crossing no pass");
      });
    });

    it("uses only the displayed version's transportation facts", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const superseded = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        await tx.listingTransportFact.create({ data: { listingVersionId: superseded.id, topic: "TRANSIT_PASS", state: "AVAILABLE" } });
        const canyon = (await fixtures(tx)).find((l) => l.programLocationId === pls.canyon);
        assert.equal(canyon.transport.TRANSIT_PASS.state, "UNKNOWN");
        const profile = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        assert.deepEqual(profile.listing.transport, canyon.transport, "the profile carries the same typed transportation facts");
      });
    });

    it("enforces charge, destination and note rules, and one row per topic", async () => {
      const version = versionOf(pls.canyon);
      const rejected = [
        ["listing_transport_facts_charge_check", { topic: "WORK_RIDES", state: "AVAILABLE", chargeState: "CHARGED", chargeCents: 500 }],
        ["listing_transport_facts_charge_check", { topic: "WORK_RIDES", state: "AVAILABLE", chargeState: "CHARGED", chargeBasis: "PER_RIDE" }],
        ["listing_transport_facts_charge_check", { topic: "WORK_RIDES", state: "AVAILABLE", chargeState: "CHARGED", chargeCents: 0, chargeBasis: "PER_RIDE" }],
        ["listing_transport_facts_charge_check", { topic: "TRANSIT_PASS", state: "AVAILABLE", chargeState: "NONE", chargeCents: 500, chargeBasis: "PER_RIDE" }],
        ["listing_transport_facts_charge_check", { topic: "NEARBY_TRANSIT", state: "AVAILABLE", chargeState: "CHARGED" }],
        ["listing_transport_facts_charge_check", { topic: "WORK_RIDES", state: "NOT_AVAILABLE", chargeState: "NONE" }],
        ["listing_transport_facts_destinations_check", { topic: "WORK_RIDES", state: "NOT_AVAILABLE", destinations: "Anywhere" }],
        ["listing_transport_facts_destinations_check", { topic: "WORK_RIDES", state: "AVAILABLE", destinations: "   " }],
        ["listing_transport_facts_note_check", { topic: "APPOINTMENT_RIDES", state: "CONDITIONAL" }],
        ["listing_transport_facts_note_check", { topic: "APPOINTMENT_RIDES", state: "CONDITIONAL", note: "\t\n" }],
        ["listing_transport_facts_note_check", { topic: "TRANSIT_PASS", state: "UNKNOWN", note: "Source is silent" }],
        ["listing_transport_facts_note_check", { topic: "WORK_RIDES", state: "AVAILABLE", note: "" }],
      ];
      for (const [constraint, row] of rejected) {
        await expectRejectedFresh(constraint, async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingTransportFact.create({ data: { listingVersionId: version, ...row } });
        });
      }
      await expectRejectedFresh("listing_transport_facts_listing_version_id_topic_key", async (tx) => {
        await applyFixtures(tx, seedData);
        await tx.listingTransportFact.create({ data: { listingVersionId: versionOf(pls.desert), topic: "WORK_RIDES", state: "UNKNOWN" } });
      });
    });
  });

  describe("typed accessibility facts", () => {
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const versionOf = (id) => seedData.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED").id;
    const noAccess = { STEP_FREE_ENTRY: false, GROUND_FLOOR_ACCESS: false, ELEVATOR_ACCESS: false, ROLL_IN_SHOWER: false, SHOWER_SEAT: false, GRAB_BARS: false, WIDE_BATHROOM_DOORWAY: false, WRITTEN_INSTRUCTIONS: false, LARGE_PRINT_MATERIALS: false, SIGN_LANGUAGE_INTERPRETER: false, TEXT_BASED_CONTACT: false };
    const noFamily = { alone: false, under5: 0, age5to12: 0, age13to17: 0, partner: false, otherMembers: 0, CHILDCARE: false, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: false };
    const base = { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: { WORK_START: null, PERSONAL_OUTINGS: null, VISITORS: null, PHONE_USE: null }, includeUnknownWaits: false, acceptingOnly: false, family: noFamily, includeUnknownFamily: false, accessibility: noAccess, includeUnknownAccessibility: false, sortChoice: null };
    const withAccess = (accessibility, extra = {}) => ({ ...base, accessibility: { ...noAccess, ...accessibility }, ...extra });
    const results = (listings, criteria) => searchListings(listings, criteria, { now: NOW }).results.map((r) => [r.listing.programName, r.unconfirmedAccessibility]);
    const fixtures = async (tx) => (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));

    it("loads the same accessibility facts and gives the same filter results as the demo catalog", async () => {
      const demo = await createDemoCatalog().listPublished();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = await fixtures(tx);
        const access = (listings) => Object.fromEntries(listings.map((l) => [l.programName, l.accessibility]));
        assert.deepEqual(access(fromDatabase), access(demo));
        for (const [label, criteria] of [
          ["step-free entry", withAccess({ STEP_FREE_ENTRY: true })],
          ["step-free entry and a roll-in shower", withAccess({ STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true })],
          ["step-free entry and a roll-in shower, unconfirmed included", withAccess({ STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true }, { includeUnknownAccessibility: true })],
          ["ground-floor access", withAccess({ GROUND_FLOOR_ACCESS: true })],
          ["ground floor and an elevator, unconfirmed included", withAccess({ GROUND_FLOOR_ACCESS: true, ELEVATOR_ACCESS: true }, { includeUnknownAccessibility: true })],
        ]) {
          assert.deepEqual(results(fromDatabase, criteria), results(demo, criteria), label);
        }
        const canyon = fromDatabase.find((l) => l.programName === "Canyon Path Residence");
        assert.deepEqual(canyon.accessibility.STEP_FREE_ENTRY, { state: "AVAILABLE", scope: "Entry (extent not specified in the reviewed listing)", note: null });
        assert.deepEqual(results(fromDatabase, withAccess({ STEP_FREE_ENTRY: true, ROLL_IN_SHOWER: true }, { includeUnknownAccessibility: true })).find(([name]) => name === "Canyon Path Residence"), ["Canyon Path Residence", ["ROLL_IN_SHOWER"]], "step-free entry leaves the bathroom feature unconfirmed");
        assert.deepEqual(results(fromDatabase, withAccess({ GROUND_FLOOR_ACCESS: true, STEP_FREE_ENTRY: true, ELEVATOR_ACCESS: true }, { includeUnknownAccessibility: true })).find(([name]) => name === "Desert Crossing Living"), ["Desert Crossing Living", ["STEP_FREE_ENTRY", "ELEVATOR_ACCESS"]], "a ground-floor room leaves the step-free route and elevator unconfirmed");
      });
    });

    it("stores and matches several features, scopes and conditions written through Prisma (fictional test rows)", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const riverbend = versionOf(pls.riverbend);
        const desert = versionOf(pls.desert);
        await tx.listingAccessibilityFact.createMany({
          data: [
            { listingVersionId: riverbend, topic: "ROLL_IN_SHOWER", state: "AVAILABLE", scope: "One accessible room", note: "Reserve at intake." },
            { listingVersionId: riverbend, topic: "GRAB_BARS", state: "AVAILABLE", scope: "Resident bathrooms" },
            { listingVersionId: riverbend, topic: "SHOWER_SEAT", state: "NOT_AVAILABLE" },
            { listingVersionId: riverbend, topic: "SIGN_LANGUAGE_INTERPRETER", state: "CONDITIONAL", scope: "Intake appointments", note: "Needs three days notice." },
            { listingVersionId: desert, topic: "GRAB_BARS", state: "AVAILABLE", scope: "Bathroom of the ground-floor room" },
            { listingVersionId: desert, topic: "ELEVATOR_ACCESS", state: "NOT_AVAILABLE", note: "Single-story building." },
          ],
        });
        const listings = await fixtures(tx);
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.riverbend).accessibility.ROLL_IN_SHOWER, { state: "AVAILABLE", scope: "One accessible room", note: "Reserve at intake." });
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.riverbend).accessibility.SIGN_LANGUAGE_INTERPRETER, { state: "CONDITIONAL", scope: "Intake appointments", note: "Needs three days notice." });
        const names = (criteria) => results(listings, criteria).map(([name]) => name);
        assert.deepEqual(names(withAccess({ ROLL_IN_SHOWER: true, GRAB_BARS: true })), ["Riverbend Transition House"], "two confirmed bathroom features");
        assert.deepEqual(names(withAccess({ GRAB_BARS: true })), ["Desert Crossing Living", "Riverbend Transition House"]);
        assert.deepEqual(names(withAccess({ ROLL_IN_SHOWER: true, SHOWER_SEAT: true }, { includeUnknownAccessibility: true })), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend's confirmed refusal is never included");
        assert.deepEqual(names(withAccess({ GROUND_FLOOR_ACCESS: true, ELEVATOR_ACCESS: true }, { includeUnknownAccessibility: true })).includes("Desert Crossing Living"), false, "a confirmed elevator refusal excludes Desert Crossing");
        assert.deepEqual(names(withAccess({ GRAB_BARS: true, SIGN_LANGUAGE_INTERPRETER: true })), [], "a conditional feature is not a strict match");
        assert.deepEqual(results(listings, withAccess({ GRAB_BARS: true, SIGN_LANGUAGE_INTERPRETER: true }, { includeUnknownAccessibility: true })).find(([name]) => name === "Riverbend Transition House"), ["Riverbend Transition House", ["SIGN_LANGUAGE_INTERPRETER"]]);
      });
    });

    it("uses only the displayed version's accessibility facts", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const superseded = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        await tx.listingAccessibilityFact.create({ data: { listingVersionId: superseded.id, topic: "ROLL_IN_SHOWER", state: "AVAILABLE", scope: "Everywhere" } });
        const canyon = (await fixtures(tx)).find((l) => l.programLocationId === pls.canyon);
        assert.equal(canyon.accessibility.ROLL_IN_SHOWER.state, "UNKNOWN");
        const profile = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        assert.deepEqual(profile.listing.accessibility, canyon.accessibility, "the profile carries the same typed accessibility facts");
      });
    });

    it("requires a scope for confirmed or conditional features, a condition for conditional ones, and one row per feature", async () => {
      const version = versionOf(pls.riverbend);
      const rejected = [
        ["listing_accessibility_facts_scope_check", { topic: "ROLL_IN_SHOWER", state: "AVAILABLE" }],
        ["listing_accessibility_facts_scope_check", { topic: "GRAB_BARS", state: "AVAILABLE", scope: "   " }],
        ["listing_accessibility_facts_scope_check", { topic: "SIGN_LANGUAGE_INTERPRETER", state: "CONDITIONAL", note: "Needs three days notice." }],
        ["listing_accessibility_facts_scope_check", { topic: "ELEVATOR_ACCESS", state: "NOT_AVAILABLE", scope: "Whole building" }],
        ["listing_accessibility_facts_scope_check", { topic: "STEP_FREE_ENTRY", state: "UNKNOWN", scope: "Entry" }],
        ["listing_accessibility_facts_note_check", { topic: "SIGN_LANGUAGE_INTERPRETER", state: "CONDITIONAL", scope: "Intake appointments" }],
        ["listing_accessibility_facts_note_check", { topic: "WIDE_BATHROOM_DOORWAY", state: "UNKNOWN", note: "Source is silent" }],
        ["listing_accessibility_facts_note_check", { topic: "GRAB_BARS", state: "AVAILABLE", scope: "Resident bathrooms", note: "\t\n" }],
      ];
      for (const [constraint, row] of rejected) {
        await expectRejectedFresh(constraint, async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingAccessibilityFact.create({ data: { listingVersionId: version, ...row } });
        });
      }
      await expectRejectedFresh("listing_accessibility_facts_listing_version_id_topic_key", async (tx) => {
        await applyFixtures(tx, seedData);
        await tx.listingAccessibilityFact.create({ data: { listingVersionId: versionOf(pls.desert), topic: "GROUND_FLOOR_ACCESS", state: "UNKNOWN" } });
      });
    });
  });

  describe("typed financial assistance facts", () => {
    const NOW = DEMO_AS_OF;
    const pls = seedData.ids.programLocations;
    const fixtureVersionIds = new Set(seedData.listingVersions.map((v) => v.id));
    const versionOf = (id) => seedData.listingVersions.find((v) => v.programLocationId === id && v.status === "PUBLISHED").id;
    const noAid = { HOUSING_COST_GRANT: false, PAYMENT_ARRANGEMENT: false, INSURANCE_COUNSELING: false, INSURANCE_SUBSTANCE_USE_TREATMENT: false, INSURANCE_MEDICAL_CARE: false };
    const noFamily = { alone: false, under5: 0, age5to12: 0, age13to17: 0, partner: false, otherMembers: 0, CHILDCARE: false, PARENTING_SUPPORT: false, REUNIFICATION_SUPPORT: false };
    const base = { place: null, placeInput: null, radiusMiles: null, maxWeeklyCents: null, includeUnknownCost: false, maxWaitDays: { WORK_START: null, PERSONAL_OUTINGS: null, VISITORS: null, PHONE_USE: null }, includeUnknownWaits: false, acceptingOnly: false, family: noFamily, includeUnknownFamily: false, aid: noAid, includeUnknownAid: false, sortChoice: null };
    const withAid = (aid, extra = {}) => ({ ...base, aid: { ...noAid, ...aid }, ...extra });
    const results = (listings, criteria) => searchListings(listings, criteria, { now: NOW }).results.map((r) => [r.listing.programName, r.unconfirmedAid]);
    const fixtures = async (tx) => (await createDatabaseCatalog(async () => tx).listPublished({ now: NOW })).filter((l) => fixtureVersionIds.has(l.listingVersionId));

    it("loads the same financial assistance facts and gives the same filter results as the demo catalog", async () => {
      const demo = await createDemoCatalog().listPublished();
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const fromDatabase = await fixtures(tx);
        const aid = (listings) => Object.fromEntries(listings.map((l) => [l.programName, l.aid]));
        assert.deepEqual(aid(fromDatabase), aid(demo));
        for (const [label, criteria] of [
          ["a grant", withAid({ HOUSING_COST_GRANT: true })],
          ["a grant, unconfirmed included", withAid({ HOUSING_COST_GRANT: true }, { includeUnknownAid: true })],
          ["counseling insurance, unconfirmed included", withAid({ INSURANCE_COUNSELING: true }, { includeUnknownAid: true })],
          ["a plan and treatment insurance, unconfirmed included", withAid({ PAYMENT_ARRANGEMENT: true, INSURANCE_SUBSTANCE_USE_TREATMENT: true }, { includeUnknownAid: true })],
        ]) {
          assert.deepEqual(results(fromDatabase, criteria), results(demo, criteria), label);
        }
        for (const listing of fromDatabase) for (const fact of Object.values(listing.aid)) assert.equal(fact.state, "UNKNOWN", `${listing.programName}: the reviewed wording confirms no aid`);
        assert.deepEqual(results(fromDatabase, withAid({ INSURANCE_COUNSELING: true })), [], "Canyon Path's and Desert Crossing's service coverage stays unknown");
      });
    });

    it("stores and matches documented, conditional and refused options written through Prisma (fictional test rows)", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const riverbend = versionOf(pls.riverbend);
        const desert = versionOf(pls.desert);
        await tx.listingAidFact.createMany({
          data: [
            { listingVersionId: riverbend, topic: "PAYMENT_ARRANGEMENT", state: "AVAILABLE", documentation: "A weekly payment plan" },
            { listingVersionId: riverbend, topic: "INSURANCE_COUNSELING", state: "AVAILABLE", documentation: "A fictional state plan may cover counseling visits", note: "Coverage depends on the plan." },
            { listingVersionId: riverbend, topic: "HOUSING_COST_GRANT", state: "NOT_AVAILABLE", note: "No assistance fund." },
            { listingVersionId: desert, topic: "HOUSING_COST_GRANT", state: "AVAILABLE", documentation: "A county rent assistance fund", note: "Applications close in spring." },
            { listingVersionId: desert, topic: "PAYMENT_ARRANGEMENT", state: "CONDITIONAL", documentation: "A weekly payment plan", note: "Agreed with staff at intake." },
          ],
        });
        // The seed's own Desert Crossing counseling row is explicit UNKNOWN; replace nothing.
        const listings = await fixtures(tx);
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.desert).aid.HOUSING_COST_GRANT, { state: "AVAILABLE", documentation: "A county rent assistance fund", note: "Applications close in spring." });
        assert.deepEqual(listings.find((l) => l.programLocationId === pls.riverbend).aid.INSURANCE_COUNSELING, { state: "AVAILABLE", documentation: "A fictional state plan may cover counseling visits", note: "Coverage depends on the plan." });
        const names = (criteria) => results(listings, criteria).map(([name]) => name);
        assert.deepEqual(names(withAid({ HOUSING_COST_GRANT: true })), ["Desert Crossing Living"], "Riverbend's documented plan is not a grant");
        assert.deepEqual(names(withAid({ PAYMENT_ARRANGEMENT: true })), ["Riverbend Transition House"], "Desert Crossing's plan is only by arrangement");
        assert.deepEqual(names(withAid({ HOUSING_COST_GRANT: true }, { includeUnknownAid: true })), ["Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"], "Riverbend's confirmed refusal is never included");
        assert.deepEqual(names(withAid({ INSURANCE_COUNSELING: true })), ["Riverbend Transition House"], "insurance for counseling is documented only at Riverbend");
        assert.deepEqual(names(withAid({ HOUSING_COST_GRANT: true, INSURANCE_COUNSELING: true })), [], "no program documents both");
        // Documented aid never brings an over-budget program into strict results.
        assert.deepEqual(names(withAid({ HOUSING_COST_GRANT: true }, { maxWeeklyCents: 20999 })), [], "Desert Crossing is $210 a week, over a $209.99 budget");
        assert.deepEqual(names(withAid({ HOUSING_COST_GRANT: true }, { maxWeeklyCents: 21000 })), ["Desert Crossing Living"]);
      });
    });

    it("uses only the displayed version's financial assistance facts", async () => {
      await inRollback(async (tx) => {
        await applyFixtures(tx, seedData);
        const superseded = seedData.listingVersions.find((v) => v.programLocationId === pls.canyon && v.status === "SUPERSEDED");
        await tx.listingAidFact.create({ data: { listingVersionId: superseded.id, topic: "PAYMENT_ARRANGEMENT", state: "AVAILABLE", documentation: "Everything" } });
        const canyon = (await fixtures(tx)).find((l) => l.programLocationId === pls.canyon);
        assert.equal(canyon.aid.PAYMENT_ARRANGEMENT.state, "UNKNOWN");
        const profile = await createDatabaseCatalog(async () => tx).getProfile(pls.canyon, { now: NOW });
        assert.deepEqual(profile.listing.aid, canyon.aid, "the profile carries the same typed financial assistance facts");
      });
    });

    it("requires documentation for documented or conditional options, a condition for conditional ones, and one row per option", async () => {
      const version = versionOf(pls.riverbend);
      const rejected = [
        ["listing_aid_facts_documentation_check", { topic: "HOUSING_COST_GRANT", state: "AVAILABLE" }],
        ["listing_aid_facts_documentation_check", { topic: "PAYMENT_ARRANGEMENT", state: "AVAILABLE", documentation: "   " }],
        ["listing_aid_facts_documentation_check", { topic: "PAYMENT_ARRANGEMENT", state: "CONDITIONAL", note: "Agreed with staff at intake." }],
        ["listing_aid_facts_documentation_check", { topic: "HOUSING_COST_GRANT", state: "NOT_AVAILABLE", documentation: "A county fund" }],
        ["listing_aid_facts_documentation_check", { topic: "INSURANCE_COUNSELING", state: "UNKNOWN", documentation: "Counseling visits" }],
        ["listing_aid_facts_note_check", { topic: "PAYMENT_ARRANGEMENT", state: "CONDITIONAL", documentation: "A weekly payment plan" }],
        ["listing_aid_facts_note_check", { topic: "INSURANCE_MEDICAL_CARE", state: "UNKNOWN", note: "Source is silent" }],
        ["listing_aid_facts_note_check", { topic: "INSURANCE_COUNSELING", state: "AVAILABLE", documentation: "Counseling visits", note: "\t\n" }],
      ];
      for (const [constraint, row] of rejected) {
        await expectRejectedFresh(constraint, async (tx) => {
          await applyFixtures(tx, seedData);
          await tx.listingAidFact.create({ data: { listingVersionId: version, ...row } });
        });
      }
      await expectRejectedFresh("listing_aid_facts_listing_version_id_topic_key", async (tx) => {
        await applyFixtures(tx, seedData);
        await tx.listingAidFact.create({ data: { listingVersionId: versionOf(pls.desert), topic: "INSURANCE_COUNSELING", state: "UNKNOWN" } });
      });
    });
  });

  describe("seed verification report", () => {
    it("never prints a non-fictional person, only counts", async () => {
      await inRollback(async (tx, f) => {
        await tx.account.create({ data: { displayName: "Real Looking Person", category: "PARTICIPANT", issuingAgencyId: f.agency.id, docNumber: `R${f.tag}`, isFictional: false } });
        await tx.account.create({ data: { displayName: "Extra Fictional Person", category: "PROFESSIONAL", organizationalEmail: `extra-${f.tag}@fictional-demo.example`, isFictional: true } });
        const { lines, problems } = await buildSeedReport(tx, seedData);
        const output = lines.join("\n");
        assert.ok(!output.includes("Real Looking Person") && !output.includes(`R${f.tag}`) && !output.includes("Extra Fictional Person"));
        assert.ok(problems.some((p) => /records not marked fictional \(accounts: \d+\)/.test(p)));
        assert.ok(problems.some((p) => /^accounts: \d+ unexpected rows that are not seed fixtures/.test(p)), "extra fictional rows fail verification too");
        assert.ok(!problems.join("\n").includes("Real Looking Person") && !problems.join("\n").includes("Extra Fictional Person"));
      });
    });
  });

  // PostgreSQL evaluates CHECK constraints in alphabetical order by name, so
  // each case below breaks exactly one rule to identify it unambiguously.
  describe("catalog facts and publication", () => {
    it("never stores an unknown recurring cost as zero", async () => {
      await expectRejected("listing_versions_recurring_cost_state_check", (tx, f) =>
        tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH", recurringCostState: "UNKNOWN", recurringCostMinCents: 0, recurringCostMaxCents: 0, recurringBillingPeriod: "WEEKLY", recurringCostBasis: "PER_PERSON" } }),
      );
    });

    it("requires amount, billing period and basis for a confirmed recurring cost", async () => {
      await expectRejected("listing_versions_recurring_cost_state_check", (tx, f) =>
        tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH", recurringCostState: "CONFIRMED", recurringCostMinCents: 15000, recurringCostMaxCents: 15000, recurringBillingPeriod: "WEEKLY" } }),
      );
      await expectRejected("listing_versions_recurring_cost_amounts_check", (tx, f) =>
        tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH", recurringCostState: "CONDITIONAL", recurringCostMaxCents: 15000 } }),
      );
      await expectRejected("listing_versions_recurring_cost_amounts_check", (tx, f) =>
        tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH", recurringCostState: "CONFIRMED", recurringCostMinCents: 20000, recurringCostMaxCents: 15000, recurringBillingPeriod: "WEEKLY", recurringCostBasis: "PER_PERSON" } }),
      );
    });

    it("distinguishes a confirmed zero upfront cost from an unknown one", async () => {
      await expectRejected("listing_versions_upfront_cost_check", (tx, f) =>
        tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH", upfrontCostState: "UNKNOWN", upfrontCostCents: 0 } }),
      );
      await inRollback(async (tx, f) => {
        const confirmedNone = await tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH", upfrontCostState: "CONFIRMED", upfrontCostCents: 0 } });
        assert.equal(confirmedNone.upfrontCostCents, 0);
      });
    });

    it("allows only one published version per program-location", async () => {
      await inRollback(async (tx, f) => {
        await tx.listingVersion.create({ data: publishedListing(f, { status: "SUPERSEDED" }) });
        await tx.listingVersion.create({ data: publishedListing(f, { versionNumber: 2 }) });
      });
      await expectRejected("listing_versions_one_published_per_program_location", async (tx, f) => {
        await tx.listingVersion.create({ data: publishedListing(f) });
        await tx.listingVersion.create({ data: publishedListing(f, { versionNumber: 2 }) });
      });
    });

    it("requires review attribution and a confirmation date before publication", async () => {
      await expectRejected("listing_versions_published_review_check", (tx, f) =>
        tx.listingVersion.create({ data: publishedListing(f, { reviewedById: null }) }),
      );
      await expectRejected("listing_versions_published_review_check", (tx, f) =>
        tx.listingVersion.create({ data: publishedListing(f, { lastValidConfirmationAt: null }) }),
      );
    });

    it("never enables inquiries or applications for a research-only listing", async () => {
      await expectRejected("program_locations_research_only_closed_check", (tx, f) =>
        tx.programLocation.update({ where: { id: f.programLocation.id }, data: { applicationsEnabled: true } }),
      );
      await inRollback(async (tx, f) => {
        const participating = await tx.programLocation.update({ where: { id: f.programLocation.id }, data: { participationStatus: "PARTICIPATING", applicationsEnabled: true } });
        assert.equal(participating.applicationsEnabled, true);
      });
    });

    it("stores public coordinates only as complete, in-range pairs", async () => {
      await expectRejected("locations_public_coordinates_check", (tx) =>
        tx.location.create({ data: { city: "Kingman", state: "AZ", publicLatitude: "35.18", coordinatePrecision: "GENERALIZED", isFictional: true } }),
      );
      await expectRejected("locations_public_coordinates_check", (tx) =>
        tx.location.create({ data: { city: "Kingman", state: "AZ", publicLatitude: "35.18", publicLongitude: "-114.05", isFictional: true } }),
      );
    });

    it("requires dated evidence and a URL for public webpages", async () => {
      await expectRejected("source_evidence_dated_check", async (tx, f) => {
        const version = await tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH" } });
        await tx.sourceEvidence.create({ data: { listingVersionId: version.id, fieldKey: "summary", sourceType: "PROVIDER_CONFIRMATION" } });
      });
      await expectRejected("source_evidence_webpage_url_check", async (tx, f) => {
        const version = await tx.listingVersion.create({ data: { programLocationId: f.programLocation.id, versionNumber: 1, listingType: "RESEARCH" } });
        await tx.sourceEvidence.create({ data: { listingVersionId: version.id, fieldKey: "summary", sourceType: "PUBLIC_WEBPAGE", retrievedAt: new Date() } });
      });
    });
  });

  describe("health check", () => {
    it("passes against the reachable database", async () => {
      const { logger } = captureLogger();
      const database = createDatabase(loadConfig({ NODE_ENV: "test", DATABASE_URL: url }), logger);
      try {
        assert.deepEqual(await database.check(), { status: "pass" });
      } finally {
        await database.disconnect();
      }
    });
    // The unreachable-database log-privacy case runs without a database in
    // test/log-privacy.test.js.
  });
});
