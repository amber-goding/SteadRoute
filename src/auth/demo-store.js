import { ABSOLUTE_MS, IDLE_MS } from "./participant-auth.js";
import { hashParticipantPassword } from "./secrets.js";

export const DEMO_DOC_NUMBER = "0007A";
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
    currentFacilityId: facility.id, issuingAgencyId: facility.agency.id,
    category: "PARTICIPANT", status: passwords[index] ? "ACTIVE" : "PENDING",
    activatedAt: passwords[index] ? new Date() : null,
    passwordHash: passwords[index] ? await hashParticipantPassword(passwords[index]) : null,
  })));
  const sessions = new Map();
  const attempts = new Map();
  let attemptWindow = -Infinity;

  return {
    listDemoFacilities: () => facilities,
    findFacility: (id) => facilities.find((facility) => facility.id === id),
    findAccount: (agencyId, doc) => doc === DEMO_DOC_NUMBER && accounts.find((account) => account.issuingAgencyId === agencyId),
    createSession(session) {
      for (const [key, value] of sessions) {
        if (+value.createdAt <= +session.createdAt - ABSOLUTE_MS || +value.lastActivityAt <= +session.createdAt - IDLE_MS) {
          sessions.delete(key);
        }
      }
      sessions.set(session.tokenHash, session);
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
  };
}
