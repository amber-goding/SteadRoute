import { hashParticipantPassword } from "./secrets.js";
import { DEMO_ENROLLMENT_STAFF_ID, DEMO_FACILITIES } from "./demo-store.js";
import { PROFESSIONAL_ABSOLUTE_MS, PROFESSIONAL_IDLE_MS } from "./professional-auth.js";

export const DEMO_PROFESSIONAL_EMAIL = "coiii@saguaro.example";

function isDemoFacilityOfficer(account) {
  return account?.id === DEMO_ENROLLMENT_STAFF_ID && account.assignments.some(
    (grant) => grant.permissionGroup === "COIII" && grant.scopeType === "FACILITY" && grant.facilityId === DEMO_FACILITIES[0].id,
  );
}

export async function createDemoProfessionalStore(password, consumeAttempt) {
  const credential = {
    passwordHash: await hashParticipantPassword(password), confirmedAt: null,
    authenticatorCiphertext: null, lastTotpStep: null, revision: 1,
  };
  const account = {
    id: DEMO_ENROLLMENT_STAFF_ID, displayName: "Saguaro Demo COIII", status: "ACTIVE", category: "PROFESSIONAL",
    emailVerifiedAt: new Date(0), activatedAt: new Date(0), credential,
    assignments: [{ permissionGroup: "COIII", scopeType: "FACILITY", facilityId: DEMO_FACILITIES[0].id }],
  };
  const challenges = new Map();
  const sessions = new Map();
  const codes = new Map();
  let queue = Promise.resolve();

  function findChallenge(hash) {
    const record = challenges.get(hash);
    return record ? { ...record, account } : null;
  }

  return {
    consumeAttempt,
    isDemoFacilityOfficer,
    startWorkstationSession(session, previousHash) {
      if (previousHash) sessions.delete(previousHash);
      sessions.set(session.tokenHash, session);
    },
    findAccount: (email) => email === DEMO_PROFESSIONAL_EMAIL ? account : null,
    createChallenge(data) {
      for (const [key, challenge] of challenges) {
        if (challenge.expiresAt <= data.createdAt) challenges.delete(key);
      }
      challenges.set(data.tokenHash, { ...data, attempts: 0 });
    },
    findChallenge,
    deleteChallenge: (hash) => challenges.delete(hash),
    withChallenge(hash, clock, work) {
      const result = queue.then(() => work(findChallenge(hash), {
        hasRecoveryCode: (accountId, digest) => codes.has(digest) && !codes.get(digest),
        reject(challenge) {
          const record = challenges.get(challenge.tokenHash);
          record.attempts += 1;
          return record.attempts;
        },
        finish(challenge, { step, recovery, completedAt, codes: newCodes, previousHash, session }) {
          if (challenge.setupCiphertext) {
            credential.authenticatorCiphertext = challenge.setupCiphertext;
            credential.confirmedAt = completedAt;
            credential.revision = session.revision;
            codes.clear();
            for (const digest of newCodes) codes.set(digest, null);
          }
          if (step !== null) credential.lastTotpStep = step;
          if (recovery) codes.set(recovery, completedAt);
          if (previousHash) sessions.delete(previousHash);
          sessions.set(session.tokenHash, session);
          challenges.delete(hash);
        },
      }));
      queue = result.catch(() => {});
      return result;
    },
    findSession(hash) {
      const record = sessions.get(hash);
      return record ? { ...record, account } : null;
    },
    touchSession(hash, { now, idleAfter, createdAfter }) {
      const record = sessions.get(hash);
      if (!record || record.lastActivityAt <= idleAfter || record.lastActivityAt > now || record.createdAt <= createdAfter) return false;
      record.lastActivityAt = now;
      return true;
    },
    deleteSession: (hash) => sessions.delete(hash),
    pruneSessions(now) {
      for (const [key, session] of sessions) {
        if (+session.createdAt <= +now - PROFESSIONAL_ABSOLUTE_MS || +session.lastActivityAt <= +now - PROFESSIONAL_IDLE_MS) sessions.delete(key);
      }
    },
  };
}
