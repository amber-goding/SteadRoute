import { randomBytes } from "node:crypto";
import { hashParticipantPassword, sameSecret, tokenDigest } from "./secrets.js";
import { cleanDocNumber } from "./participant-auth.js";
import { participantPasswordProblem } from "./password-policy.js";

export const CODE_LIFETIMES = Object.freeze({ ACTIVATION: 24 * 60 * 60_000, RESET: 15 * 60_000 });
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const maxAttempts = 5;

function makeCode() {
  return Array.from(randomBytes(20), (byte) => alphabet[byte & 31]).join("");
}

function codeDigest(code, doc) {
  return tokenDigest(`${doc}:${code}`);
}

function usable(account, facility, purpose) {
  if (!account || facility?.status !== "ACTIVE" || facility.agency.status !== "ACTIVE" ||
      account.category !== "PARTICIPANT" || account.currentFacilityId !== facility.id ||
      account.issuingAgencyId !== facility.agency.id) return false;
  return purpose === "ACTIVATION"
    ? account.status === "PENDING" && !account.activatedAt && !account.passwordHash
    : account.status === "ACTIVE" && !!account.activatedAt && !!account.passwordHash;
}

// Staff identity for issuing comes from exactly one source:
// - `staffId`: an account the calling router derived from its own session (the local fictional workstation demo).
// - `staffSession`: a signed-in staff session token (hosted DOC address, deployment plan H6). The store verifies the
//   session (account, current assignments, session limits, sign-in method and workstation grant) inside the issuing
//   transaction, and the staff member is that session's account. A store without a session verifier refuses it.
// `requireStaffSession` (hosted DOC address) refuses `staffId`, so a caller can never name the issuing staff member.
// Either way, the staff member's current COIII assignment at this facility is re-checked inside the transaction that
// writes the code, at a decision time read after the staff member's rows are locked, and the code records that
// assignment.
export function createParticipantEnrollment(store, { clock = () => new Date(), requireStaffSession = false } = {}) {
  if (requireStaffSession && typeof store.staffActor !== "function") throw new Error("Session-based code issuing needs a store that verifies staff sessions.");
  let passwordWrites = 0;

  async function issue({ staffId, staffSession, facility, docNumber, purpose, identityVerified }) {
    const bySession = staffSession !== undefined;
    if (bySession === (staffId !== undefined) || (!bySession && requireStaffSession)) return { status: "refused" };
    if (bySession ? typeof staffSession !== "string" || !staffSession || typeof store.staffActor !== "function"
      : typeof staffId !== "string" || !staffId) return { status: "refused" };
    if (identityVerified !== true || typeof purpose !== "string" || !Object.hasOwn(CODE_LIFETIMES, purpose)) return { status: "refused" };
    const doc = cleanDocNumber(docNumber);
    if (!doc) return { status: "unavailable" };
    // A first check before the participant is locked; the one that counts is inside the transaction below.
    const staffNow = async (records, now) => bySession
      ? (typeof records.staffActor === "function" ? (await records.staffActor(staffSession, now))?.id ?? null : null)
      : staffId;
    const earlyStaff = await staffNow(store, clock());
    if (!earlyStaff || !await store.enrollmentAssignment(earlyStaff, facility.id, clock())) return { status: "refused" };

    return store.withEnrollmentAccount(facility.agency.id, doc, async (account, records) => {
      // Wait for the issuing staff member's rows first (the database store share-locks the session and the facility
      // COIII rows), then read the decision time. The session, its workstation grant and the assignment are all judged
      // at that time, and the code is issued and expires from it, so authority that ran out while this transaction
      // waited for the locks never counts. Nothing is replaced unless that judgment passes.
      if (typeof records.lockStaff === "function") await records.lockStaff(bySession ? { staffSession } : { staffId }, facility.id);
      else if (bySession) return { status: "refused" };
      const now = clock();
      const currentFacility = await records.findFacility(facility.id);
      const issuer = await staffNow(records, now);
      const assignmentId = issuer && await records.enrollmentAssignment(issuer, facility.id, now);
      if (!assignmentId) return { status: "refused" };
      if (!usable(account, currentFacility, purpose)) return { status: "unavailable" };

      const code = makeCode();
      const expiresAt = new Date(+now + CODE_LIFETIMES[purpose]);
      await records.replaceEnrollmentCode({
        accountId: account.id, facilityId: facility.id, assignmentId,
        purpose, digest: codeDigest(code, doc), issuedAt: now, expiresAt,
      });
      return { status: "ok", code: code.match(/.{4}/g).join("-"), expiresAt };
    });
  }

  async function redeem({ facility, purpose, docNumber, code, password, confirmation, ip }) {
    const doc = cleanDocNumber(docNumber);
    if (!doc || typeof purpose !== "string" || !Object.hasOwn(CODE_LIFETIMES, purpose)) return { status: "invalid" };
    const window = CODE_LIFETIMES.RESET;
    const startedAt = new Date(Math.floor(+clock() / window) * window);
    if (!await store.consumeAttempt(tokenDigest(`participant-enrollment:${ip}`), startedAt, 60)) {
      return { status: "limited" };
    }

    return store.withEnrollmentAccount(facility.agency.id, doc, async (account, records) => {
      const now = clock();
      if (!usable(account, await records.findFacility(facility.id), purpose)) return { status: "invalid" };
      const pending = await records.activeEnrollmentCode(account.id);
      if (pending?.purpose !== purpose || pending.facilityId !== facility.id || +pending.expiresAt <= +now) {
        return { status: "invalid" };
      }
      const normalized = typeof code === "string" && code.length <= 40 ? code.replace(/[\s-]/g, "").toUpperCase() : "";
      if (!sameSecret(codeDigest(normalized, doc), pending.digest)) {
        await records.rejectEnrollmentCode(pending, now, maxAttempts);
        return { status: "invalid" };
      }
      const passwordProblem = participantPasswordProblem(password, confirmation, doc);
      if (passwordProblem) return { status: "password", problem: passwordProblem };
      if (passwordWrites >= 2) return { status: "busy" };
      passwordWrites += 1;
      try {
        const passwordHash = await hashParticipantPassword(password);
        const finishedAt = clock();
        if (+pending.expiresAt <= +finishedAt) return { status: "invalid" };
        await records.completeEnrollment({ account, pending, passwordHash, now: finishedAt });
      } finally {
        passwordWrites -= 1;
      }
      return { status: "ok" };
    });
  }

  return { issue, redeem, issuesFromSession: typeof store.staffActor === "function" };
}
