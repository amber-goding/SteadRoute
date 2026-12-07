// Regression: the fictional seed must exercise the access rules rather than
// bypass them. Every grant is attributed (PRD section 17) and made by an
// account that held authority to make it (PRD sections 3 and 5).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as data from "../prisma/seed-data.js";

const accountsById = new Map(data.accounts.map((a) => [a.id, a]));
const programsById = new Map(data.programs.map((p) => [p.id, p]));
const grantedStatuses = new Set(["ACTIVE", "SUSPENDED"]);

// Which grantor assignment may grant a target assignment.
function grantorHasAuthority(grantor, target) {
  switch (target.permissionGroup) {
    case "ADMINISTRATOR":
    case "SUPERVISOR":
    case "DESIGNATED_REVIEWER":
    case "SENSITIVE_QUESTION_REVIEWER":
      return grantor.permissionGroup === "ADMINISTRATOR";
    case "COIII":
      return grantor.permissionGroup === "SUPERVISOR" && grantor.facilityId === target.facilityId;
    case "PROVIDER_MANAGER":
      return grantor.permissionGroup === "DESIGNATED_REVIEWER";
    case "LISTING_EDITOR":
    case "INTAKE_STAFF": {
      if (grantor.permissionGroup !== "PROVIDER_MANAGER") return false;
      const targetOrg = target.organizationId ?? programsById.get(target.programId)?.organizationId;
      return grantor.organizationId === targetOrg || (grantor.programId !== null && grantor.programId === target.programId);
    }
    default:
      return false;
  }
}

// The grantor must have held that authority at the moment of the grant.
function heldAuthorityAt(accountId, target, at) {
  return data.accessAssignments.some(
    (g) =>
      g.accountId === accountId &&
      g.grantedAt <= at &&
      (g.status === "ACTIVE" || (g.status === "REVOKED" && g.revokedAt > at)) &&
      grantorHasAuthority(g, target),
  );
}

describe("seed access attribution", () => {
  it("attributes every granted assignment to an account or, for the first administrator only, the setup command", () => {
    for (const a of data.accessAssignments.filter((x) => grantedStatuses.has(x.status) || x.grantedAt)) {
      assert.ok(a.grantedAt instanceof Date, `${a.id} has a grant time`);
      if (a.grantSource === "SETUP_COMMAND") {
        assert.equal(a.permissionGroup, "ADMINISTRATOR", `${a.id}: setup command grants administrators only`);
        assert.equal(a.grantedById, null);
      } else {
        assert.equal(a.grantSource, "ACCOUNT", `${a.id} has a grant source`);
        assert.ok(accountsById.has(a.grantedById), `${a.id} names a seeded granting account`);
      }
    }
    assert.equal(data.accessAssignments.filter((a) => a.grantSource === "SETUP_COMMAND").length, 1, "exactly one bootstrap grant");
  });

  it("never lets an account grant itself", () => {
    for (const a of data.accessAssignments) assert.notEqual(a.grantedById, a.accountId, a.id);
  });

  it("only grants through an account that held the authority at the time", () => {
    for (const a of data.accessAssignments.filter((x) => x.grantSource === "ACCOUNT")) {
      assert.ok(heldAuthorityAt(a.grantedById, a, a.grantedAt), `${a.permissionGroup} ${a.id} granted by ${accountsById.get(a.grantedById).displayName} without authority`);
    }
  });

  it("records actor, time and reason for every revocation or suspension, by someone with authority", () => {
    for (const a of data.accessAssignments) {
      if (a.status === "REVOKED" || a.revokedAt) {
        assert.ok(a.revokedAt > a.grantedAt, `${a.id} revoked after it was granted`);
        assert.ok(accountsById.has(a.revokedById), `${a.id} names who revoked it`);
        assert.ok(a.revocationReason?.trim(), `${a.id} has a revocation reason`);
        assert.ok(heldAuthorityAt(a.revokedById, a, a.revokedAt), `${a.id} revoked by an account with authority`);
      }
      if (a.status === "SUSPENDED" || a.suspendedAt) {
        assert.ok(accountsById.has(a.suspendedById) && a.suspensionReason?.trim(), `${a.id} suspension is attributed`);
      }
    }
  });

  it("attributes enabled participant capabilities to a COIII covering that facility", () => {
    for (const c of data.participantCapabilities) {
      if (c.inquiriesEnabled || c.applicationsEnabled) {
        const covers = data.accessAssignments.some((a) => a.accountId === c.lastChangedById && a.permissionGroup === "COIII" && a.facilityId === c.facilityId && a.status === "ACTIVE");
        assert.ok(covers && c.lastChangedAt instanceof Date, `${c.id} enabled by a covering COIII`);
      }
    }
    for (const change of data.participantCapabilityChanges) {
      assert.ok(accountsById.has(change.changedById) && change.reason.trim(), `${change.id} attributed with a reason`);
    }
  });
});

describe("seed is fictional", () => {
  it("marks every root record fictional and uses reserved example domains", () => {
    for (const rows of [data.agencies, data.facilities, data.accounts, data.organizations, data.locations]) {
      for (const row of rows) assert.equal(row.isFictional, true, row.id);
    }
    for (const a of data.accounts.filter((x) => x.organizationalEmail)) assert.match(a.organizationalEmail, /@[a-z-]+\.example$/);
    for (const o of data.organizations.filter((x) => x.website)) assert.match(o.website, /^https:\/\/[a-z-]+\.fictional-demo\.example$/);
  });

  it("contains no credential material", () => {
    for (const a of data.accounts) {
      for (const key of Object.keys(a)) assert.doesNotMatch(key, /password|secret|token|totp|recovery|hash/i, `${a.id}.${key}`);
    }
  });
});

describe("seeded waiting periods", () => {
  // A typed wait drives filters and cards; the reviewed statement drives the
  // profile. A confirmed, conditional or indefinite wait must never sit beside
  // a profile topic that reads "Not yet confirmed".
  const topicFor = { WORK_START: "EMPLOYMENT", PERSONAL_OUTINGS: "PERSONAL_OUTINGS", VISITORS: "VISITORS", PHONE_USE: "PHONE_USE" };
  const versionIds = new Set(data.listingVersions.map((v) => v.id));

  it("records at most one typed wait per version and activity, on existing versions", () => {
    const keys = data.listingWaitPeriods.map((w) => `${w.listingVersionId}:${w.activity}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const w of data.listingWaitPeriods) assert.ok(versionIds.has(w.listingVersionId), w.id);
  });

  it("states every typed wait in the same version's reviewed profile wording", () => {
    for (const w of data.listingWaitPeriods.filter((x) => x.state !== "UNKNOWN")) {
      const fact = data.listingFacts.find((f) => f.listingVersionId === w.listingVersionId && f.factKey === topicFor[w.activity]);
      assert.ok(fact && fact.state !== "UNKNOWN", `${w.id} (${w.activity}) has a reviewed ${topicFor[w.activity]} statement`);
    }
  });

  it("follows the database rules for days and notes", () => {
    for (const w of data.listingWaitPeriods) {
      if (w.state === "CONFIRMED") assert.ok(Number.isInteger(w.days) && w.days >= 0 && w.days <= 2147483647, w.id);
      else assert.equal(w.days, null, w.id);
      if (w.state === "UNKNOWN") assert.equal(w.note, null, w.id);
      if (w.state === "CONDITIONAL" || w.state === "INDEFINITE") assert.ok(typeof w.note === "string" && w.note.trim() !== "", w.id);
    }
  });
});

describe("seeded family facts", () => {
  // Typed family facts drive filters, cards and profile rows; reviewed
  // statements drive the profile wording. A stated fact must have a
  // non-unknown reviewed statement behind it for the same version.
  const statementFor = { PARTICIPANT_ALONE: "REENTRY_ACCEPTANCE", CHILDREN: "FAMILY_HOUSING", PARTNER: "FAMILY_HOUSING", OTHER_MEMBERS: "FAMILY_HOUSING", COMBINED_HOUSEHOLD: "FAMILY_HOUSING", CHILDCARE: "SERVICES", PARENTING_SUPPORT: "SERVICES", REUNIFICATION_SUPPORT: "SERVICES" };
  const versionIds = new Set(data.listingVersions.map((v) => v.id));

  it("records at most one fact per version and topic, on existing versions", () => {
    const keys = data.listingFamilyFacts.map((f) => `${f.listingVersionId}:${f.topic}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const f of data.listingFamilyFacts) assert.ok(versionIds.has(f.listingVersionId), f.id);
  });

  it("backs every stated family fact with the same version's reviewed wording", () => {
    for (const f of data.listingFamilyFacts.filter((x) => x.state !== "UNKNOWN")) {
      const statement = data.listingFacts.find((s) => s.listingVersionId === f.listingVersionId && s.factKey === statementFor[f.topic]);
      assert.ok(statement && statement.state !== "UNKNOWN", `${f.id} (${f.topic}) has a reviewed ${statementFor[f.topic]} statement`);
    }
  });

  it("follows the database rules for limits and notes", () => {
    for (const f of data.listingFamilyFacts) {
      const limits = [f.maxCount, f.minAgeYears, f.maxAgeYears];
      if (f.state === "AVAILABLE" && f.topic === "CHILDREN") assert.ok(f.maxCount >= 1 && f.minAgeYears >= 0 && f.maxAgeYears <= 17 && f.minAgeYears <= f.maxAgeYears, f.id);
      else if (f.state === "AVAILABLE" && f.topic === "OTHER_MEMBERS") assert.ok(f.maxCount >= 1 && f.minAgeYears === null && f.maxAgeYears === null, f.id);
      else if (f.state === "AVAILABLE" && f.topic === "COMBINED_HOUSEHOLD") assert.ok(f.maxCount >= 2 && f.minAgeYears === null && f.maxAgeYears === null, f.id);
      else assert.deepEqual(limits, [null, null, null], f.id);
      if (f.state === "UNKNOWN") assert.equal(f.note, null, f.id);
      if (f.state === "CONDITIONAL") assert.ok(typeof f.note === "string" && f.note.trim() !== "", f.id);
    }
  });
});

describe("seeded employment facts", () => {
  // Typed employment facts drive filters, cards and profile rows; reviewed
  // statements drive the profile wording. A stated fact must have a
  // non-unknown reviewed statement behind it for the same version.
  const statementFor = { ENTRY_WITHOUT_JOB: "EMPLOYMENT", SHIFT_EVENING: "EMPLOYMENT", SHIFT_OVERNIGHT: "EMPLOYMENT", SHIFT_WEEKEND: "EMPLOYMENT", SHIFT_VARIABLE: "EMPLOYMENT", EMPLOYMENT_ASSISTANCE: "SERVICES", JOB_TRAINING: "SERVICES" };
  const versionIds = new Set(data.listingVersions.map((v) => v.id));

  it("records at most one fact per version and topic, on existing versions", () => {
    const keys = data.listingEmploymentFacts.map((f) => `${f.listingVersionId}:${f.topic}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const f of data.listingEmploymentFacts) assert.ok(versionIds.has(f.listingVersionId), f.id);
  });

  it("backs every stated employment fact with the same version's reviewed wording", () => {
    for (const f of data.listingEmploymentFacts.filter((x) => x.state !== "UNKNOWN")) {
      const statement = data.listingFacts.find((s) => s.listingVersionId === f.listingVersionId && s.factKey === statementFor[f.topic]);
      assert.ok(statement && statement.state !== "UNKNOWN", `${f.id} (${f.topic}) has a reviewed ${statementFor[f.topic]} statement`);
    }
    const referrals = data.listingFacts.filter((s) => s.factKey === "SERVICES" && /employment referrals/i.test(s.statement ?? "")).map((s) => s.listingVersionId).sort();
    const assisted = data.listingEmploymentFacts.filter((f) => f.topic === "EMPLOYMENT_ASSISTANCE" && f.state === "AVAILABLE").map((f) => f.listingVersionId).sort();
    assert.deepEqual(assisted, referrals, "employment assistance is stated exactly where the reviewed services mention employment referrals");
    assert.ok(!data.listingEmploymentFacts.some((f) => f.topic === "JOB_TRAINING" && f.state !== "UNKNOWN"), "referrals are not job training");
  });

  it("follows the database rule for notes", () => {
    for (const f of data.listingEmploymentFacts) {
      if (f.state === "UNKNOWN") assert.equal(f.note, null, f.id);
      if (f.state === "CONDITIONAL") assert.ok(typeof f.note === "string" && f.note.trim() !== "", f.id);
    }
  });
});

describe("seeded transportation facts", () => {
  // Typed transportation facts drive filters, cards and profile rows; reviewed
  // statements drive the profile wording. A stated fact must have a
  // non-unknown reviewed TRANSPORTATION statement behind it for the same version.
  const versionIds = new Set(data.listingVersions.map((v) => v.id));
  const stated = data.listingTransportFacts.filter((f) => f.state !== "UNKNOWN");

  it("records at most one fact per version and topic, on existing versions", () => {
    const keys = data.listingTransportFacts.map((f) => `${f.listingVersionId}:${f.topic}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const f of data.listingTransportFacts) assert.ok(versionIds.has(f.listingVersionId), f.id);
  });

  it("backs every stated transportation fact with the same version's reviewed wording, and never invents a pass or a price", () => {
    for (const f of stated) {
      const statement = data.listingFacts.find((s) => s.listingVersionId === f.listingVersionId && s.factKey === "TRANSPORTATION");
      assert.ok(statement && statement.state !== "UNKNOWN", `${f.id} (${f.topic}) has a reviewed TRANSPORTATION statement`);
    }
    assert.ok(!data.listingTransportFacts.some((f) => f.topic === "TRANSIT_PASS" && f.state !== "UNKNOWN"), "nearby transit and ride statements never state a pass");
    for (const f of data.listingTransportFacts) assert.equal(f.chargeCents, null, "no reviewed statement confirms a transport price");
    const desert = data.listingTransportFacts.find((f) => f.topic === "WORK_RIDES");
    assert.equal(desert.chargeState, "CHARGED", "Desert Crossing's reviewed rides carry an additional charge");
    const charges = data.listingFacts.find((s) => s.listingVersionId === desert.listingVersionId && s.factKey === "ADDITIONAL_CHARGES");
    assert.match(charges.statement, /amount is not confirmed/);
  });

  it("follows the database rules for charges, destinations and notes", () => {
    for (const f of data.listingTransportFacts) {
      const rideOrPass = f.topic !== "NEARBY_TRANSIT" && (f.state === "AVAILABLE" || f.state === "CONDITIONAL");
      if (!rideOrPass) assert.deepEqual([f.chargeState, f.chargeCents, f.chargeBasis], ["UNKNOWN", null, null], f.id);
      assert.equal(f.chargeCents === null, f.chargeBasis === null, f.id);
      if (f.destinations !== null) assert.ok(f.state === "AVAILABLE" || f.state === "CONDITIONAL", f.id);
      if (f.state === "UNKNOWN") assert.equal(f.note, null, f.id);
      if (f.state === "CONDITIONAL") assert.ok(typeof f.note === "string" && f.note.trim() !== "", f.id);
    }
  });
});

describe("seeded accessibility facts", () => {
  // Typed accessibility facts drive filters, cards and profile rows; reviewed
  // statements drive the profile wording. A stated fact must have a
  // non-unknown reviewed ACCESSIBILITY statement behind it for the same version.
  const versionIds = new Set(data.listingVersions.map((v) => v.id));
  const stated = data.listingAccessibilityFacts.filter((f) => f.state !== "UNKNOWN");

  it("records at most one fact per version and feature, on existing versions", () => {
    const keys = data.listingAccessibilityFacts.map((f) => `${f.listingVersionId}:${f.topic}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const f of data.listingAccessibilityFacts) assert.ok(versionIds.has(f.listingVersionId), f.id);
  });

  it("states only what the same version's reviewed wording supports, and never a broad claim", () => {
    for (const f of stated) {
      const statement = data.listingFacts.find((s) => s.listingVersionId === f.listingVersionId && s.factKey === "ACCESSIBILITY");
      assert.ok(statement && statement.state !== "UNKNOWN", `${f.id} (${f.topic}) has a reviewed ACCESSIBILITY statement`);
    }
    const byTopic = (topic) => data.listingAccessibilityFacts.filter((f) => f.topic === topic && f.state === "AVAILABLE");
    assert.equal(byTopic("STEP_FREE_ENTRY").length, 1, "only Canyon Path's statement says step-free entry");
    assert.equal(byTopic("GROUND_FLOOR_ACCESS").length, 1, "only Desert Crossing's statement says a ground-floor room");
    for (const topic of ["ELEVATOR_ACCESS", "ROLL_IN_SHOWER", "SHOWER_SEAT", "GRAB_BARS", "WIDE_BATHROOM_DOORWAY", "WRITTEN_INSTRUCTIONS", "LARGE_PRINT_MATERIALS", "SIGN_LANGUAGE_INTERPRETER", "TEXT_BASED_CONTACT"]) assert.equal(byTopic(topic).length, 0, `${topic} is not stated by any reviewed wording`);
    const desert = data.listingFacts.find((s) => s.factKey === "ACCESSIBILITY" && /Ground-floor/.test(s.statement));
    assert.ok(!data.listingAccessibilityFacts.some((f) => f.listingVersionId === desert.listingVersionId && (f.topic === "STEP_FREE_ENTRY" || f.topic === "ELEVATOR_ACCESS") && f.state !== "UNKNOWN"), "a ground-floor room is not a step-free route or an elevator");
    const canyon = data.listingFacts.find((s) => s.factKey === "ACCESSIBILITY" && /Step-free/.test(s.statement));
    assert.ok(!data.listingAccessibilityFacts.some((f) => f.listingVersionId === canyon.listingVersionId && ["ROLL_IN_SHOWER", "SHOWER_SEAT", "GRAB_BARS", "WIDE_BATHROOM_DOORWAY"].includes(f.topic) && f.state !== "UNKNOWN"), "step-free entry leaves the bathroom features unknown");
  });

  it("follows the database rules for scope and notes", () => {
    for (const f of data.listingAccessibilityFacts) {
      const shown = f.state === "AVAILABLE" || f.state === "CONDITIONAL";
      if (shown) assert.ok(typeof f.scope === "string" && f.scope.trim() !== "", `${f.id} states its scope`);
      else assert.equal(f.scope, null, f.id);
      if (f.state === "UNKNOWN") assert.equal(f.note, null, f.id);
      if (f.state === "CONDITIONAL") assert.ok(typeof f.note === "string" && f.note.trim() !== "", f.id);
    }
  });
});

describe("seeded financial assistance facts", () => {
  // Typed aid facts drive filters, cards and profile rows; reviewed statements
  // drive the profile wording. The reviewed wording confirms no aid, so no seeded
  // fact states an option: Canyon Path and Desert Crossing's service coverage
  // stays unknown.
  const versionIds = new Set(data.listingVersions.map((v) => v.id));

  it("records at most one fact per version and option, on existing versions", () => {
    const keys = data.listingAidFacts.map((f) => `${f.listingVersionId}:${f.topic}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const f of data.listingAidFacts) assert.ok(versionIds.has(f.listingVersionId), f.id);
  });

  it("states no aid or coverage that no reviewed wording confirms", () => {
    for (const f of data.listingAidFacts) assert.equal(f.state, "UNKNOWN", `${f.id} (${f.topic}) is not stated by any reviewed wording`);
    const statement = (version, key) => data.listingFacts.find((s) => s.listingVersionId === version && s.factKey === key);
    // Canyon Path is the only version with a housing-cost grant row.
    const canyon = data.listingAidFacts.find((f) => f.topic === "HOUSING_COST_GRANT").listingVersionId;
    assert.equal(statement(canyon, "HOUSING_COST_ASSISTANCE").state, "UNKNOWN", "the reviewed housing-cost assistance is unknown");
    assert.match(statement(canyon, "INSURANCE").statement, /Coverage for services is not confirmed/);
    const desertCounseling = data.listingAidFacts.filter((f) => f.topic === "INSURANCE_COUNSELING").map((f) => f.listingVersionId).find((v) => v !== canyon);
    assert.match(statement(desertCounseling, "INSURANCE").statement, /Counseling coverage is not confirmed/);
  });

  it("follows the database rules for documentation and notes", () => {
    for (const f of data.listingAidFacts) {
      const shown = f.state === "AVAILABLE" || f.state === "CONDITIONAL";
      if (shown) assert.ok(typeof f.documentation === "string" && f.documentation.trim() !== "", `${f.id} documents what the reviewed listing says`);
      else assert.equal(f.documentation, null, f.id);
      if (f.state === "UNKNOWN") assert.equal(f.note, null, f.id);
      if (f.state === "CONDITIONAL") assert.ok(typeof f.note === "string" && f.note.trim() !== "", f.id);
    }
  });
});

describe("seeded reentry acceptance", () => {
  // The publication minimum is a typed, attributable value, never derived from reviewed wording. Every current
  // published version records its own, with the reviewer and support behind it.
  const published = data.listingVersions.filter((v) => v.status === "PUBLISHED");
  const accounts = new Set(Object.values(data.ids.accounts));

  it("records exactly one accepted value for each published version and none elsewhere", () => {
    assert.deepEqual(data.listingReentryFacts.map((f) => f.listingVersionId).sort(), published.map((v) => v.id).sort());
    for (const f of data.listingReentryFacts) assert.equal(f.acceptance, "ACCEPTS", f.id);
    const superseded = new Set(data.listingVersions.filter((v) => v.status !== "PUBLISHED").map((v) => v.id));
    for (const f of data.listingReentryFacts) assert.equal(superseded.has(f.listingVersionId), false, f.id);
  });

  it("names the reviewer, the time and a titled, dated support, never later than the review", () => {
    for (const f of data.listingReentryFacts) {
      assert.ok(accounts.has(f.reviewedById), `${f.id} has an existing reviewer`);
      assert.ok(f.reviewedAt instanceof Date && f.supportDatedAt instanceof Date, f.id);
      assert.ok(f.supportDatedAt <= f.reviewedAt, `${f.id} is supported by something that existed when it was reviewed`);
      assert.ok(typeof f.supportTitle === "string" && f.supportTitle.trim() !== "", f.id);
      assert.equal(f.conditions, null, `${f.id} accepts without conditions`);
    }
  });

  it("gives an address only to a public source, and always to a public webpage", () => {
    for (const f of data.listingReentryFacts) {
      const isPublic = ["PUBLIC_WEBPAGE", "PUBLIC_DOCUMENT"].includes(f.supportSourceType);
      if (f.supportSourceType === "PUBLIC_WEBPAGE") assert.match(f.supportUrl, /^https:\/\/[^\s]+$/, f.id);
      if (!isPublic) assert.equal(f.supportUrl, null, `${f.id} is a private source and has no address`);
    }
  });

  it("is fictional: reserved example domains only", () => {
    for (const f of data.listingReentryFacts.filter((x) => x.supportUrl)) assert.match(new URL(f.supportUrl).hostname, /(^|\.)fictional-demo\.example$/, f.id);
  });
});
