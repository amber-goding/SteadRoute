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
    async createSession(data) {
      const db = await getClient();
      await db.participantSession.deleteMany({ where: {
        OR: [
          { createdAt: { lte: new Date(+data.createdAt - ABSOLUTE_MS) } },
          { lastActivityAt: { lte: new Date(+data.createdAt - IDLE_MS) } },
        ],
      } });
      await db.participantSession.create({ data });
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
  };
}
