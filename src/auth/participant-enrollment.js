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

export function createParticipantEnrollment(store, { clock = () => new Date() } = {}) {
  let passwordWrites = 0;

  async function issue({ staffId, facility, docNumber, purpose, identityVerified }) {
    if (typeof staffId !== "string" || !staffId || identityVerified !== true ||
        typeof purpose !== "string" || !Object.hasOwn(CODE_LIFETIMES, purpose)) return { status: "refused" };
    const doc = cleanDocNumber(docNumber);
    if (!doc) return { status: "unavailable" };
    if (!await store.enrollmentAssignment(staffId, facility.id, clock())) return { status: "refused" };

    return store.withEnrollmentAccount(facility.agency.id, doc, async (account, records) => {
      const currentFacility = await records.findFacility(facility.id);
      const now = clock();
      const assignmentId = await records.enrollmentAssignment(staffId, facility.id, now);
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

  return { issue, redeem };
}
