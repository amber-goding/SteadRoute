import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { it } from "node:test";
import { createDatabaseParticipantStore } from "../../src/auth/database-store.js";
import { ABSOLUTE_MS, IDLE_MS, createParticipantAuth } from "../../src/auth/participant-auth.js";
import { hashParticipantPassword, tokenDigest } from "../../src/auth/secrets.js";
import { createPrismaClient } from "../../src/db.js";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL is not set; the database test did not run.";
const makePassword = () => `fictional passphrase ${randomBytes(16).toString("hex")}`;

it("uses database-backed participant scope, attempt limits, expiry and revocation across app instances", { skip }, async () => {
  const db = await createPrismaClient(url);
  const rollback = new Error("roll back fictional database fixtures");
  const passwords = [makePassword(), makePassword()];
  const hashes = await Promise.all(passwords.map(hashParticipantPassword));
  try {
    await db.$transaction(async (tx) => {
      const fixtureCode = () => `TEST-${randomBytes(8).toString("hex")}`;
      const docNumber = `0007A${randomBytes(6).toString("hex")}`;
      let now = Date.now();
      async function setup(index) {
        const agency = await tx.agency.create({
          data: { code: fixtureCode(), name: "Fictional test agency", isFictional: true },
        });
        const facility = await addFacility(agency.id);
        const account = await tx.account.create({
          data: {
            category: "PARTICIPANT", status: "ACTIVE", activatedAt: new Date(now), isFictional: true,
            displayName: "Fictional participant", issuingAgencyId: agency.id, docNumber,
          },
        });
        await tx.participantProfile.create({ data: { accountId: account.id, currentFacilityId: facility.id } });
        await tx.participantCredential.create({ data: { accountId: account.id, passwordHash: hashes[index] } });
        return { agency, facility, account };
      }

      function addFacility(agencyId) {
        return tx.facility.create({
          data: { agencyId, code: fixtureCode(), name: "Fictional test facility", city: "Test City", state: "AZ", isFictional: true },
        });
      }

      const first = await setup(0);
      const second = await setup(1);
      const alternate = await addFacility(first.agency.id);
      const store = createDatabaseParticipantStore(async () => tx);
      const auth = createParticipantAuth(store, { clock: () => new Date(now) });
      const anotherApp = createParticipantAuth(createDatabaseParticipantStore(async () => tx), { clock: () => new Date(now) });
      const active = await auth.findFacility(first.facility.id);
      const ip = `test-${fixtureCode()}`;
      const tryLogin = (facility, password) => auth.signIn({ facility, docNumber, password, ip });

      assert.equal((await tryLogin(await auth.findFacility(alternate.id), passwords[0])).status, "invalid");
      assert.equal((await tryLogin(await auth.findFacility(second.facility.id), passwords[0])).status, "invalid");
      const secondLogin = await tryLogin(await auth.findFacility(second.facility.id), passwords[1]);
      assert.equal(secondLogin.status, "ok");
      assert.equal((await anotherApp.readSession(secondLogin.token)).accountId, second.account.id);

      const firstLogin = await tryLogin(active, passwords[0]);
      assert.equal(firstLogin.status, "ok");
      const tokenHash = tokenDigest(firstLogin.token);
      const stored = await tx.participantSession.findUnique({ where: { tokenHash } });
      assert.equal(stored.accountId, first.account.id);
      assert.equal(stored.facilityId, first.facility.id);
      const start = now;
      now += IDLE_MS - 1;
      assert.equal((await anotherApp.readSession(firstLogin.token)).expiresIn, 1);
      assert.equal(await anotherApp.continueSession(firstLogin.token), true);
      now = start + IDLE_MS;
      assert.equal(await anotherApp.readSession(secondLogin.token), null);
      assert.equal(await anotherApp.continueSession(secondLogin.token), false);
      assert.ok(await auth.readSession(firstLogin.token));
      await anotherApp.signOut(firstLogin.token);
      assert.equal(await auth.readSession(firstLogin.token), null);
      assert.equal(await tx.participantSession.findUnique({ where: { tokenHash } }), null);

      now += 15 * 60_000;
      const original = await tryLogin(active, passwords[0]);
      await tx.account.update({ where: { id: first.account.id }, data: { status: "SUSPENDED" } });
      assert.equal(await anotherApp.readSession(original.token), null);
      assert.equal((await tryLogin(active, passwords[0])).status, "invalid");
      await tx.account.update({ where: { id: first.account.id }, data: { status: "ACTIVE" } });
      assert.equal(await auth.readSession(original.token), null);
      const moved = await tryLogin(active, passwords[0]);
      await tx.participantProfile.update({ where: { accountId: first.account.id }, data: { currentFacilityId: alternate.id } });
      assert.equal(await anotherApp.readSession(moved.token), null);
      const replacement = await tryLogin(await auth.findFacility(alternate.id), passwords[0]);
      assert.equal(replacement.status, "ok");
      const absoluteStart = now;
      for (let minute = 4; minute < 120; minute += 4) {
        now = absoluteStart + minute * 60_000;
        assert.equal(await anotherApp.continueSession(replacement.token), true);
      }
      now = absoluteStart + ABSOLUTE_MS;
      assert.equal(await auth.readSession(replacement.token), null);

      const bucket = tokenDigest(fixtureCode());
      const startTime = new Date(now);
      const outcomes = await Promise.all(Array.from({ length: 9 }, () => store.consumeAttempt(bucket, startTime, 8)));
      assert.equal(outcomes.filter(Boolean).length, 8);
      assert.equal(await createDatabaseParticipantStore(async () => tx).consumeAttempt(bucket, startTime, 8), false);
      throw rollback;
    }, { timeout: 20000 });
    assert.fail("fictional database test must roll back");
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await db.$disconnect();
  }
});
