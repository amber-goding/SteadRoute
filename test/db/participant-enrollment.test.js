import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { createParticipantEnrollment } from "../../src/auth/participant-enrollment.js";
import { createParticipantAuth } from "../../src/auth/participant-auth.js";
import { newToken, tokenDigest } from "../../src/auth/secrets.js";
import { createPrismaClient } from "../../src/db.js";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL is not set; the database test did not run.";
const unique = () => randomBytes(8).toString("hex");

it("Prisma records authorized activation and reset, rejects retired hashes and revokes sessions", { skip }, async () => {
  const db = await createPrismaClient(url);
  const stamp = unique();
  const now = new Date(Date.now() - 24 * 60 * 60_000);
  const before = new Date(+now - 60_000);
  const docNumber = "0010B" + stamp;
  const name = "Fictional enrollment " + stamp;
  const passwords = [`demo river ${unique()}`, `demo willow ${unique()}`];
  const created = {};
  try {
    const agency = created.agency = await db.agency.create({ data: { code: stamp, name, isFictional: true } });
    const facility = created.facility = await db.facility.create({ data: { agencyId: agency.id, code: stamp, name, city: "Test City", state: "AZ", isFictional: true } });
    async function staff(type) {
      return db.account.create({ data: {
        displayName: type + " " + name, category: "PROFESSIONAL", status: "ACTIVE", activatedAt: before,
        organizationalEmail: `${type}-${stamp}@fictional-demo.example`, emailVerifiedAt: before, isFictional: true,
      } });
    }
    const grantor = created.grantor = await staff("supervisor");
    const coiii = created.staff = await staff("coiii");
    const assignment = created.assignment = await db.accessAssignment.create({ data: {
      accountId: coiii.id, facilityId: facility.id, scopeType: "FACILITY", permissionGroup: "COIII",
      status: "ACTIVE", grantedAt: before, grantedById: grantor.id, grantSource: "ACCOUNT",
    } });
    const participant = created.participant = await db.account.create({ data: {
      displayName: name, category: "PARTICIPANT", issuingAgencyId: agency.id, docNumber, isFictional: true,
    } });
    await db.participantProfile.create({ data: { accountId: participant.id, currentFacilityId: facility.id } });
    const store = createDatabaseParticipantStore(async () => db);
    const auth = createParticipantAuth(store, { clock: () => now });
    const access = createParticipantEnrollment(store, { clock: () => now });
    const scope = await auth.findFacility(facility.id);
    const ip = `fictional-${stamp}`;
    const issue = (purpose, staffId = coiii.id) => access.issue({ staffId, facility: scope, docNumber, purpose, identityVerified: true });
    const redeem = (purpose, code, password) => access.redeem({ facility: scope, purpose, code, docNumber, password, confirmation: password, ip });
    const signIn = (password) => auth.signIn({ facility: scope, docNumber, password, ip });

    assert.equal((await issue("ACTIVATION", grantor.id)).status, "refused");
    const activation = await issue("ACTIVATION");
    assert.equal(activation.status, "ok");
    const replacement = await issue("ACTIVATION");
    assert.equal((await redeem("ACTIVATION", activation.code, passwords[0])).status, "invalid");
    assert.equal((await redeem("ACTIVATION", replacement.code, passwords[0])).status, "ok");
    const previous = await signIn(passwords[0]);
    assert.equal(previous.status, "ok");
    assert.equal((await auth.readSession(previous.token)).accountId, participant.id);
    const oldHash = (await db.participantCredential.findUnique({ where: { accountId: participant.id } })).passwordHash;
    const reset = await issue("RESET");
    assert.equal(reset.status, "ok");
    for (let index = 0; index < 5; index += 1) assert.equal((await redeem("RESET", "wrong", passwords[1])).status, "invalid");
    assert.equal((await redeem("RESET", reset.code, passwords[1])).status, "invalid");
    assert.ok(await auth.readSession(previous.token));
    const newReset = await issue("RESET");
    assert.equal((await redeem("RESET", newReset.code, passwords[1])).status, "ok");
    const rejected = await store.createSession({
      tokenHash: tokenDigest(newToken()), accountId: participant.id, facilityId: facility.id, createdAt: now, lastActivityAt: now,
    }, oldHash);
    assert.equal(rejected, false);
    assert.equal(await auth.readSession(previous.token), null);
    assert.equal((await signIn(passwords[0])).status, "invalid");
    assert.equal((await signIn(passwords[1])).status, "ok");
    await db.accessAssignment.update({
      where: { id: assignment.id }, data: { status: "SUSPENDED", suspendedAt: now, suspendedById: grantor.id, suspensionReason: "Fictional test" },
    });
    assert.equal((await issue("RESET")).status, "refused");
    const history = await db.participantAccessCode.findMany({ where: { accountId: participant.id } });
    assert.deepEqual(history.map((row) => row.endReason).sort(), ["ATTEMPTS", "REPLACED", "USED", "USED"]);
    assert.ok(history.every((row) => row.assignmentId === assignment.id && /^[a-f0-9]{64}$/.test(row.digest)));
  } finally {
    if (created.participant) {
      await db.participantAccessCode.deleteMany({ where: { accountId: created.participant.id } });
      await db.participantProfile.deleteMany({ where: { accountId: created.participant.id } });
      await db.account.delete({ where: { id: created.participant.id } });
    }
    if (created.assignment) await db.accessAssignment.delete({ where: { id: created.assignment.id } });
    for (const staff of [created.staff, created.grantor]) {
      if (staff) await db.account.delete({ where: { id: staff.id } });
    }
    if (created.facility) await db.facility.delete({ where: { id: created.facility.id } });
    if (created.agency) await db.agency.delete({ where: { id: created.agency.id } });
    const buckets = ["network:", "participant-enrollment:"].map((prefix) => tokenDigest(`${prefix}fictional-${stamp}`));
    if (created.agency) buckets.push(tokenDigest(`participant:${created.agency.id}:${docNumber}`));
    await db.participantSignInAttempt.deleteMany({ where: { key: { in: buckets } } });
    await db.$disconnect();
  }
});
