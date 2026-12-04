import { randomBytes } from "node:crypto";
import { createAuthenticator } from "./authenticator.js";
import { isToken, newToken, tokenDigest, validProfessionalPassword, verifyParticipantPassword } from "./secrets.js";

export const PROFESSIONAL_IDLE_MS = 15 * 60_000;
export const PROFESSIONAL_ABSOLUTE_MS = 8 * 60 * 60_000;
export const PROFESSIONAL_WARNING_MS = 60_000;
export const CHALLENGE_MS = 5 * 60_000;
const MAX_FACTOR_FAILURES = 5;

export function accountIsActive(account, now) {
  return account?.category === "PROFESSIONAL" && account.status === "ACTIVE" &&
    account.emailVerifiedAt && account.emailVerifiedAt <= now && account.activatedAt && account.activatedAt <= now &&
    account.credential && account.assignments.length > 0;
}

function validChallenge(challenge, now) {
  return challenge && challenge.expiresAt > now && challenge.attempts < MAX_FACTOR_FAILURES &&
    accountIsActive(challenge.account, now) && challenge.revision === challenge.account.credential.revision;
}

function recoveryDigest(accountId, code) {
  return tokenDigest(`professional-recovery:${accountId}:${code}`);
}

function makeRecoveryCodes() {
  return Array.from({ length: 8 }, () => randomBytes(12).toString("hex"));
}

export function createProfessionalAuth(store, { key, isDemo = false, workstationOnly = false, passwordOnlyAccount, clock = () => new Date() }) {
  if (passwordOnlyAccount && !isDemo) throw new Error("Password-only demo accounts require the local fictional workstation.");
  if (workstationOnly && (!isDemo || !store.isDemoFacilityOfficer)) throw new Error("Workstation access requires the fictional DOC store.");
  const authenticator = workstationOnly ? null : createAuthenticator(key);
  let passwordChecks = 0;

  async function start({ email, password, ip, previousToken }) {
    const now = clock();
    const address = typeof email === "string" && email.length <= 254 ? email.trim().toLowerCase() : "";
    const window = new Date(Math.floor(+now / PROFESSIONAL_IDLE_MS) * PROFESSIONAL_IDLE_MS);
    if (!await store.consumeAttempt(tokenDigest(`professional-network:${ip}`), window, 60)) return { status: "limited" };
    if (!/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+$/.test(address) || !validProfessionalPassword(password)) return { status: "invalid" };
    if (!await store.consumeAttempt(tokenDigest(`professional-email:${address}`), window, 8) || passwordChecks >= 4) {
      return { status: "limited" };
    }
    passwordChecks += 1;
    let account;
    let verified;
    let verifiedRevision;
    try {
      account = await store.findAccount(address, now);
      verifiedRevision = account?.credential?.revision;
      verified = await verifyParticipantPassword(password, accountIsActive(account, now) ? account.credential.passwordHash : null);
    } finally {
      passwordChecks -= 1;
    }
    if (!verified) return { status: "invalid" };
    const token = newToken();
    const createdAt = clock();
    await store.pruneSessions(createdAt);
    if (workstationOnly || passwordOnlyAccount?.(account)) {
      if (!accountIsActive(account, createdAt) || (workstationOnly && !store.isDemoFacilityOfficer(account)) || account.credential.revision !== verifiedRevision) {
        return { status: "invalid" };
      }
      await store.startWorkstationSession({
        tokenHash: tokenDigest(token), accountId: account.id, revision: verifiedRevision, workstationOnly: true,
        createdAt, lastActivityAt: createdAt,
      }, isToken(previousToken) ? tokenDigest(previousToken) : null);
      return { status: "ok", token, passwordComplete: true };
    }
    await store.createChallenge({
      tokenHash: tokenDigest(token), accountId: account.id, revision: verifiedRevision,
      createdAt, expiresAt: new Date(+createdAt + CHALLENGE_MS),
      setupCiphertext: account.credential.confirmedAt ? null : authenticator.create(account.id),
    });
    return { status: "ok", token };
  }

  async function inspectChallenge(token) {
    if (workstationOnly || !isToken(token)) return null;
    const now = clock();
    const challenge = await store.findChallenge(tokenDigest(token), now);
    if (!validChallenge(challenge, now)) return null;
    return {
      setupKey: challenge.setupCiphertext ? authenticator.setupKey(challenge.accountId, challenge.setupCiphertext) : null,
      expiresIn: +challenge.expiresAt - +now,
    };
  }

  async function verifyFactor({ token, code, method, previousToken }) {
    if (workstationOnly || !isToken(token)) return { status: "expired" };
    const hash = tokenDigest(token);
    return store.withChallenge(hash, clock, async (challenge, records) => {
      const now = clock();
      if (!validChallenge(challenge, now)) return { status: "expired" };
      const { account, accountId, setupCiphertext } = challenge;
      const { credential } = account;
      const input = typeof code === "string" && code.length <= 40 ? code.trim() : "";
      let step = null;
      let recovery = null;
      if (method === "authenticator") {
        step = authenticator.validate(accountId, setupCiphertext ?? credential.authenticatorCiphertext, input, now);
        if (step !== null && credential.lastTotpStep !== null && step <= credential.lastTotpStep) step = null;
      }
      if (method === "recovery" && !setupCiphertext) {
        const normalized = input.replace(/[\s-]/g, "").toLowerCase();
        if (/^[0-9a-f]{24}$/.test(normalized)) {
          const digest = recoveryDigest(accountId, normalized);
          if (await records.hasRecoveryCode(accountId, digest)) recovery = digest;
        }
      }
      if (step === null && recovery === null) {
        const attempts = await records.reject(challenge);
        return { status: attempts >= MAX_FACTOR_FAILURES ? "expired" : "invalid" };
      }
      const completedAt = clock();
      if (completedAt >= challenge.expiresAt) return { status: "expired" };
      const codes = setupCiphertext ? makeRecoveryCodes() : [];
      const sessionToken = newToken();
      await records.finish(challenge, {
        step, recovery, completedAt, codes: codes.map((value) => recoveryDigest(accountId, value)),
        previousHash: isToken(previousToken) ? tokenDigest(previousToken) : null,
        session: {
          tokenHash: tokenDigest(sessionToken), accountId, revision: challenge.revision + (setupCiphertext ? 1 : 0),
          createdAt: completedAt, lastActivityAt: completedAt,
        },
      });
      return { status: "ok", token: sessionToken, recoveryCodes: codes.map((value) => value.match(/.{4}/g).join("-")) };
    });
  }

  async function readSession(token) {
    if (!isToken(token)) return null;
    const now = clock();
    const tokenHash = tokenDigest(token);
    const session = await store.findSession(tokenHash, now);
    if (!session) return null;
    const { account } = session;
    const validMethod = session.workstationOnly
      ? (workstationOnly && store.isDemoFacilityOfficer(account)) || passwordOnlyAccount?.(account)
      : !workstationOnly && account?.credential?.confirmedAt;
    if (!accountIsActive(account, now) || !validMethod || session.revision !== account.credential.revision) {
      await store.deleteSession(tokenHash);
      return null;
    }
    const idleExpiry = +session.lastActivityAt + PROFESSIONAL_IDLE_MS;
    const absoluteExpiry = +session.createdAt + PROFESSIONAL_ABSOLUTE_MS;
    const expiresIn = Math.min(idleExpiry, absoluteExpiry) - +now;
    if (expiresIn <= 0) return null;
    return {
      accountId: account.id, displayName: account.displayName, assignments: account.assignments,
      expiresIn, absoluteFirst: absoluteExpiry <= idleExpiry,
    };
  }

  return {
    isDemo, workstationOnly, mixedWorkstation: !!passwordOnlyAccount, start, inspectChallenge, verifyFactor, readSession,
    async continueSession(token) {
      if (!await readSession(token)) return false;
      const now = clock();
      return store.touchSession(tokenDigest(token), {
        now, idleAfter: new Date(+now - PROFESSIONAL_IDLE_MS), createdAfter: new Date(+now - PROFESSIONAL_ABSOLUTE_MS),
      });
    },
    async signOut(token) {
      if (isToken(token)) await store.deleteSession(tokenDigest(token));
    },
    async cancelChallenge(token) {
      if (isToken(token)) await store.deleteChallenge(tokenDigest(token));
    },
  };
}
