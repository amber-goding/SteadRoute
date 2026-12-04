import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createPrismaClient } from "../../src/db.js";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { createProfessionalDatabaseStore } from "../../src/auth/professional-database.js";
import { createProfessionalAuth } from "../../src/auth/professional-auth.js";
import { hashParticipantPassword, tokenDigest } from "../../src/auth/secrets.js";
import { authenticatorCode } from "../professional-fixtures.js";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL is not set; the database test did not run.";

it("professional MFA persists encrypted setup and one-time proofs and rechecks database roles", { skip }, async () => {
  const db = await createPrismaClient(url);
  const identity = randomBytes(8).toString("hex");
  const email = `mfa-${identity}@fictional-demo.example`;
  const password = `fictional professional ${identity}`;
  const ip = `professional-${identity}`;
  let now = new Date(Date.now() - 60 * 60_000);
  const before = new Date(+now - 60_000);
  const created = {};
  try {
    const agency = created.agency = await db.agency.create({ data: { code: identity, name: "Fictional MFA agency", isFictional: true } });
    const facility = created.facility = await db.facility.create({
      data: { agencyId: agency.id, code: identity, name: "Fictional MFA facility", city: "Test City", state: "AZ", isFictional: true },
    });
    const account = created.account = await db.account.create({
      data: { displayName: "Fictional MFA staff", category: "PROFESSIONAL", status: "ACTIVE", isFictional: true,
        organizationalEmail: email, activatedAt: before, emailVerifiedAt: before },
    });
    const supervisor = created.supervisor = await db.account.create({
      data: { displayName: "Fictional supervisor", category: "PROFESSIONAL", isFictional: true,
        organizationalEmail: `supervisor-${identity}@fictional-demo.example` },
    });
    const assignment = created.assignment = await db.accessAssignment.create({
      data: { accountId: account.id, facilityId: facility.id, permissionGroup: "COIII", scopeType: "FACILITY",
        status: "ACTIVE", grantedAt: before, grantSource: "ACCOUNT", grantedById: supervisor.id },
    });
    await db.professionalCredential.create({ data: { accountId: account.id, passwordHash: await hashParticipantPassword(password) } });
    const getClient = async () => db;
    const { consumeAttempt } = createDatabaseParticipantStore(getClient);
    const key = randomBytes(32);
    const setupAuth = createProfessionalAuth(createProfessionalDatabaseStore(getClient, consumeAttempt), { key, clock: () => now });
    const separateAuth = createProfessionalAuth(createProfessionalDatabaseStore(getClient, consumeAttempt), { key, clock: () => now });
    const start = () => setupAuth.start({ email, password, ip });
    const first = await start();
    assert.equal(first.status, "ok");
    const { setupKey } = await separateAuth.inspectChallenge(first.token);
    const pending = await db.professionalChallenge.findUnique({ where: { tokenHash: tokenDigest(first.token) } });
    assert.match(pending.setupCiphertext, /^[A-Za-z0-9_-]{64}$/);
    assert.ok(!pending.setupCiphertext.includes(setupKey));
    const firstCode = authenticatorCode(setupKey, now);
    const enrolled = await separateAuth.verifyFactor({ token: first.token, code: firstCode, method: "authenticator" });
    assert.equal(enrolled.status, "ok");
    assert.equal(enrolled.recoveryCodes.length, 8);
    assert.equal((await setupAuth.readSession(enrolled.token)).accountId, account.id);
    assert.ok(await db.professionalSession.findUnique({ where: { tokenHash: tokenDigest(enrolled.token) } }));
    assert.equal(await db.professionalChallenge.findUnique({ where: { tokenHash: tokenDigest(first.token) } }), null);
    const credential = await db.professionalCredential.findUniqueOrThrow({ where: { accountId: account.id } });
    assert.equal(credential.authenticatorCiphertext, pending.setupCiphertext);
    const second = await start();
    assert.equal((await separateAuth.verifyFactor({ token: second.token, code: firstCode, method: "authenticator" })).status, "invalid");
    now = new Date(+now + 30_000);
    const verified = await separateAuth.verifyFactor({
      token: second.token, code: authenticatorCode(setupKey, now), method: "authenticator", previousToken: enrolled.token,
    });
    assert.equal(verified.status, "ok");
    assert.equal(await setupAuth.readSession(enrolled.token), null);

    const third = await start();
    const recovery = enrolled.recoveryCodes[0];
    assert.equal((await separateAuth.verifyFactor({ token: third.token, code: recovery, method: "recovery" })).status, "ok");
    const fourth = await start();
    assert.equal((await separateAuth.verifyFactor({ token: fourth.token, code: recovery, method: "recovery" })).status, "invalid");
    const storedCodes = await db.professionalRecoveryCode.findMany({ where: { accountId: account.id } });
    assert.equal(storedCodes.filter((row) => row.usedAt !== null).length, 1);
    assert.ok(storedCodes.every((row) => /^[0-9a-f]{64}$/.test(row.digest)));

    await db.accessAssignment.update({
      where: { id: assignment.id }, data: { status: "SUSPENDED", suspendedAt: now, suspendedById: supervisor.id, suspensionReason: "Fictional test" },
    });
    assert.equal(await separateAuth.readSession(verified.token), null);
    assert.equal((await start()).status, "invalid");
    assert.equal(await setupAuth.inspectChallenge(fourth.token), null);
  } finally {
    try {
      if (created.assignment) await db.accessAssignment.delete({ where: { id: created.assignment.id } });
      for (const account of [created.account, created.supervisor]) {
        if (account) await db.account.delete({ where: { id: account.id } });
      }
      if (created.facility) await db.facility.delete({ where: { id: created.facility.id } });
      if (created.agency) await db.agency.delete({ where: { id: created.agency.id } });
      await db.participantSignInAttempt.deleteMany({
        where: { key: { in: [tokenDigest(`professional-network:${ip}`), tokenDigest(`professional-email:${email}`)] } },
      });
    } finally {
      await db.$disconnect();
    }
  }
});
