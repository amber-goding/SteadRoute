import { ABSOLUTE_MS, IDLE_MS } from "./participant-auth.js";

const facilityFields = { id: true, name: true, status: true, agency: { select: { id: true, name: true, status: true } } };
const identityFields = {
  id: true, category: true, status: true, activatedAt: true, issuingAgencyId: true,
  participantProfile: { select: { currentFacilityId: true } },
};

function identity(account) {
  const { participantProfile, ...record } = account;
  return { ...record, currentFacilityId: participantProfile?.currentFacilityId };
}

export function createDatabaseParticipantStore(getClient) {
  return {
    async enrollmentAssignment(staffId, facilityId, now) {
      const db = await getClient();
      const assignment = await db.accessAssignment.findFirst({
        where: {
          accountId: staffId, facilityId, scopeType: "FACILITY", permissionGroup: "COIII",
          status: "ACTIVE", grantedAt: { lte: now },
          AND: [
            { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
            { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
          ],
          account: { status: "ACTIVE", category: "PROFESSIONAL", activatedAt: { lte: now }, emailVerifiedAt: { lte: now } },
        },
        orderBy: { id: "asc" }, select: { id: true },
      });
      return assignment?.id;
    },
    async findFacility(id) {
      const db = await getClient();
      return db.facility.findUnique({ where: { id }, select: facilityFields });
    },
    async findAccount(issuingAgencyId, docNumber) {
      const db = await getClient();
      const account = await db.account.findUnique({
        where: { issuingAgencyId_docNumber: { issuingAgencyId, docNumber } },
        select: { ...identityFields, participantCredential: { select: { passwordHash: true } } },
      });
      if (!account) return null;
      const { participantCredential, ...record } = account;
      return { ...identity(record), passwordHash: participantCredential?.passwordHash };
    },
    async createSession(data, verifiedHash) {
      const db = await getClient();
      await db.participantSession.deleteMany({ where: {
        OR: [
          { createdAt: { lte: new Date(+data.createdAt - ABSOLUTE_MS) } },
          { lastActivityAt: { lte: new Date(+data.createdAt - IDLE_MS) } },
        ],
      } });
      // Coordinate with a concurrent password reset. A sign-in that checked
      // the retired hash cannot recreate a session after revocation.
      const inserted = await db.$executeRaw`
        INSERT INTO participant_sessions (token_hash, account_id, facility_id, created_at, last_activity_at)
        SELECT ${data.tokenHash}, account_id, ${data.facilityId}::uuid, ${data.createdAt}, ${data.lastActivityAt}
        FROM participant_credentials
        WHERE account_id = ${data.accountId}::uuid AND password_hash = ${verifiedHash}
        FOR UPDATE
      `;
      return inserted === 1;
    },
    async findSession(tokenHash) {
      const db = await getClient();
      const session = await db.participantSession.findUnique({
        where: { tokenHash },
        select: {
          createdAt: true, lastActivityAt: true,
          credential: { select: { account: { select: identityFields } } },
          facility: { select: facilityFields },
        },
      });
      if (!session) return null;
      const { credential, ...record } = session;
      return { ...record, account: identity(credential.account) };
    },
    async touchSession(tokenHash, { now, idleAfter, createdAfter }) {
      const db = await getClient();
      const result = await db.participantSession.updateMany({
        where: { tokenHash, lastActivityAt: { gt: idleAfter, lte: now }, createdAt: { gt: createdAfter } },
        data: { lastActivityAt: now },
      });
      return result.count === 1;
    },
    async deleteSession(tokenHash) {
      const db = await getClient();
      await db.participantSession.deleteMany({ where: { tokenHash } });
    },
    async consumeAttempt(key, windowStart, limit) {
      const db = await getClient();
      await db.participantSignInAttempt.deleteMany({ where: { windowStart: { lt: windowStart } } });
      // One conditional increment across all app processes. A full bucket
      // returns no row and never permits a password verification.
      const rows = await db.$queryRaw`
        INSERT INTO participant_sign_in_attempts (key, window_start, attempts)
        VALUES (${key}, ${windowStart}, 1)
        ON CONFLICT (key, window_start) DO UPDATE
        SET attempts = participant_sign_in_attempts.attempts + 1
        WHERE participant_sign_in_attempts.attempts < ${limit}
        RETURNING attempts
      `;
      return rows.length === 1;
    },
    async withEnrollmentAccount(agencyId, docNumber, work) {
      const db = await getClient();
      return db.$transaction(async (tx) => {
        // All replacements, incorrect attempts and redemptions for the
        // participant run under the same account lock. Protect current
        // facility scope from a concurrent profile transfer as well.
        await tx.$queryRaw`
          SELECT account.id
          FROM accounts AS account
          JOIN participant_profiles AS profile ON profile.account_id = account.id
          WHERE account.issuing_agency_id = ${agencyId}::uuid AND account.doc_number = ${docNumber}
          FOR UPDATE OF account, profile
        `;
        const scoped = createDatabaseParticipantStore(async () => tx);
        return work(await scoped.findAccount(agencyId, docNumber), {
          findFacility: scoped.findFacility,
          enrollmentAssignment: scoped.enrollmentAssignment,
          async replaceEnrollmentCode(data) {
            await tx.participantAccessCode.updateMany({
              where: { accountId: data.accountId, endedAt: null },
              data: { endedAt: data.issuedAt, endReason: "REPLACED" },
            });
            await tx.participantAccessCode.create({ data });
          },
          activeEnrollmentCode: (accountId) => tx.participantAccessCode.findFirst({ where: { accountId, endedAt: null } }),
          async rejectEnrollmentCode(pending, now, limit) {
            const attempts = pending.attempts + 1;
            await tx.participantAccessCode.update({
              where: { id: pending.id },
              data: attempts >= limit ? { attempts, endedAt: now, endReason: "ATTEMPTS" } : { attempts },
            });
          },
          async completeEnrollment({ account, pending, passwordHash, now }) {
            const accountId = account.id;
            if (pending.purpose === "ACTIVATION") {
              await tx.account.update({ where: { id: accountId }, data: { status: "ACTIVE", activatedAt: now } });
              await tx.participantCredential.create({ data: { accountId, passwordHash } });
            } else {
              await tx.participantCredential.update({ where: { accountId }, data: { passwordHash } });
              await tx.participantSession.deleteMany({ where: { accountId } });
            }
            await tx.participantAccessCode.update({
              where: { id: pending.id }, data: { endedAt: now, endReason: "USED" },
            });
          },
        });
      });
    },
  };
}
