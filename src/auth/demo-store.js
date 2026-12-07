import { ABSOLUTE_MS, IDLE_MS, eligible, sessionLimit } from "./participant-auth.js";
import { hashParticipantPassword } from "./secrets.js";

export const DEMO_DOC_NUMBER = "0007A";
export const DEMO_ACTIVATION_DOC_NUMBER = "0010B";
export const DEMO_ENROLLMENT_STAFF_ID = "demo-saguaro-coiii";
export const DEMO_FACILITIES = Object.freeze([
  { id: "00000000-0000-4000-8000-000000000101", name: "Saguaro Demo Facility", agencyName: "Saguaro Demo Agency" },
  { id: "00000000-0000-4000-8000-000000000102", name: "Juniper Demo Facility", agencyName: "Juniper Demo Agency" },
]);

export async function createDemoParticipantStore(passwords = []) {
  const facilities = DEMO_FACILITIES.map(({ id, name, agencyName }) => ({
    id, name, status: "ACTIVE", agency: { id: `agency-${id}`, name: agencyName, status: "ACTIVE" },
  }));
  const accounts = await Promise.all(facilities.map(async (facility, index) => ({
    id: `demo-participant-${index + 1}`,
    docNumber: DEMO_DOC_NUMBER,
    currentFacilityId: facility.id, issuingAgencyId: facility.agency.id,
    category: "PARTICIPANT", status: passwords[index] ? "ACTIVE" : "PENDING",
    activatedAt: passwords[index] ? new Date() : null,
    passwordHash: passwords[index] ? await hashParticipantPassword(passwords[index]) : null,
  })));
  accounts.push({
    id: "demo-participant-activation",
    docNumber: DEMO_ACTIVATION_DOC_NUMBER,
    currentFacilityId: facilities[0].id, issuingAgencyId: facilities[0].agency.id,
    category: "PARTICIPANT", status: "PENDING", activatedAt: null, passwordHash: null,
  });
  const sessions = new Map();
  // Saved programs by participant account, newest first. In memory only: the
  // fictional demo shortlist resets when the server restarts.
  const saved = new Map();
  const enrollmentCodes = new Map();
  const attempts = new Map();
  let attemptWindow = -Infinity;
  let enrollmentQueue = Promise.resolve();
  const findAccount = (agencyId, doc) => accounts.find((account) => account.issuingAgencyId === agencyId && account.docNumber === doc);
  const findFacility = (id) => facilities.find((facility) => facility.id === id);
  function liveSession(tokenHash, accountId, now) {
    const session = sessions.get(tokenHash);
    if (!session || session.accountId !== accountId || sessionLimit(session) <= +now) return false;
    return eligible(accounts.find((account) => account.id === accountId), findFacility(session.facilityId));
  }
  const enrollmentAssignment = (staffId, facilityId) =>
    staffId === DEMO_ENROLLMENT_STAFF_ID && facilityId === facilities[0].id ? "demo-saguaro-assignment" : null;

  return {
    listDemoFacilities: () => facilities,
    findFacility,
    findAccount,
    enrollmentAssignment,
    createSession(session, verifiedHash) {
      if (accounts.find((account) => account.id === session.accountId)?.passwordHash !== verifiedHash) return false;
      for (const [key, value] of sessions) {
        if (+value.createdAt <= +session.createdAt - ABSOLUTE_MS || +value.lastActivityAt <= +session.createdAt - IDLE_MS) {
          sessions.delete(key);
        }
      }
      sessions.set(session.tokenHash, session);
      return true;
    },
    findSession(key) {
      const session = sessions.get(key);
      if (!session) return null;
      return {
        ...session,
        account: accounts.find((account) => account.id === session.accountId),
        facility: facilities.find((facility) => facility.id === session.facilityId),
      };
    },
    touchSession(key, { now, idleAfter, createdAfter }) {
      const session = sessions.get(key);
      if (!session || session.lastActivityAt <= idleAfter || session.createdAt <= createdAfter || session.lastActivityAt > now) return false;
      session.lastActivityAt = now;
      return true;
    },
    deleteSession: (key) => sessions.delete(key),
    listSavedPrograms: (accountId) => (saved.get(accountId) ?? []).map((entry) => ({ ...entry })),
    // Both changes run only while the session is live at `now` (idle and
    // absolute limits) and the account, current facility and agency are
    // eligible, judged here with the same rule as sign-in and every session
    // read. Synchronous, so nothing can change between that check and the
    // write, and a repeated or simultaneous save finds the entry and creates one.
    saveProgram({ tokenHash, accountId, programLocationId, now }) {
      if (!liveSession(tokenHash, accountId, now)) return { status: "session" };
      const mine = saved.get(accountId) ?? [];
      if (mine.some((entry) => entry.programLocationId === programLocationId)) return { status: "exists" };
      saved.set(accountId, [{ programLocationId, savedAt: new Date(+now) }, ...mine]);
      return { status: "saved" };
    },
    removeSavedProgram({ tokenHash, accountId, programLocationId, now }) {
      if (!liveSession(tokenHash, accountId, now)) return { status: "session" };
      const mine = saved.get(accountId) ?? [];
      const kept = mine.filter((entry) => entry.programLocationId !== programLocationId);
      saved.set(accountId, kept);
      return { status: kept.length < mine.length ? "removed" : "absent" };
    },
    consumeAttempt(key, startedAt, limit) {
      if (+startedAt > attemptWindow) {
        attempts.clear();
        attemptWindow = +startedAt;
      }
      if (+startedAt < attemptWindow) return false;
      const count = attempts.get(key) ?? 0;
      if (count >= limit) return false;
      attempts.set(key, count + 1);
      return true;
    },
    withEnrollmentAccount(agencyId, doc, work) {
      const operation = enrollmentQueue.then(() => work(findAccount(agencyId, doc), {
        findFacility,
        enrollmentAssignment,
        replaceEnrollmentCode(data) {
          enrollmentCodes.set(data.accountId, { ...data, attempts: 0 });
        },
        activeEnrollmentCode: (accountId) => enrollmentCodes.get(accountId),
        rejectEnrollmentCode(pending, now, limit) {
          pending.attempts += 1;
          if (pending.attempts >= limit) enrollmentCodes.delete(pending.accountId);
        },
        completeEnrollment({ account, pending, passwordHash, now }) {
          if (pending.purpose === "ACTIVATION") {
            account.status = "ACTIVE";
            account.activatedAt = now;
          }
          account.passwordHash = passwordHash;
          for (const [key, session] of sessions) {
            if (session.accountId === account.id) sessions.delete(key);
          }
          enrollmentCodes.delete(account.id);
        },
      }));
      enrollmentQueue = operation.catch(() => {});
      return operation;
    },
  };
}
