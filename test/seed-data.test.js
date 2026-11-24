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
