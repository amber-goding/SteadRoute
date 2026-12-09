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

// The password-only exceptions (PRD section 5, AC09). Each is fictional-only and names where it applies:
// - "local-demo": the local fictional workstation listener (loopback only, never production or database mode).
// - "hosted-doc": the hosted fictional demonstration's DOC address. Every password-only session there is started under,
//   and counts only while, a current presenter-authorized workstation grant (src/hosted/workstation.js), and no
//   authenticator path exists on that address.
export const PASSWORD_ONLY_SCOPES = Object.freeze(["local-demo", "hosted-doc"]);

// A password-only session's workstation grant check. A session started under a grant counts only while that grant is
// current; where a grant is required (hosted DOC), a session without one never counts.
export function workstationGrantCurrent(session, now, required) {
  if (!session.workstationGrantHash) return !required;
  return !!session.workstationGrant && session.workstationGrant.expiresAt > now;
}

// `refuseAccount` (hosted web address): accounts that may not sign in here at all, refused after the password check and
// before any authenticator challenge or session is created, and refused again on every session read.
export function createProfessionalAuth(store, { key, isDemo = false, workstationOnly = false, passwordOnlyAccount, exception = passwordOnlyAccount ? "local-demo" : null, refuseAccount = null, clock = () => new Date() }) {
  if (exception !== null && !PASSWORD_ONLY_SCOPES.includes(exception)) throw new Error("Unknown password-only exception scope.");
  if (exception !== null && typeof passwordOnlyAccount !== "function") throw new Error("A password-only exception needs its account rule.");
  if (exception === "local-demo" && !isDemo) throw new Error("Password-only demo accounts require the local fictional workstation.");
  if (exception === "hosted-doc" && (isDemo || workstationOnly || refuseAccount)) throw new Error("The hosted DOC exception cannot be combined with the local demonstration modes or an account refusal.");
  if (refuseAccount !== null && (typeof refuseAccount !== "function" || isDemo || workstationOnly || exception !== null)) throw new Error("An account refusal applies only to authenticator sign-in.");
  if (workstationOnly && (!isDemo || !store.isDemoFacilityOfficer)) throw new Error("Workstation access requires the fictional DOC store.");
  const hostedDoc = exception === "hosted-doc";
  // The hosted DOC address has no authenticator path: every sign-in there is password-only or refused.
  const authenticator = workstationOnly || hostedDoc ? null : createAuthenticator(key);
  let passwordChecks = 0;

  async function start({ email, password, ip, previousToken, workstationGrant }) {
    // Hosted DOC: no sign-in attempt is even counted without this browser's workstation grant.
    if (hostedDoc && !isToken(workstationGrant)) return { status: "workstation" };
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
    const passwordOnly = workstationOnly || !!passwordOnlyAccount?.(account);
    // Hosted DOC: an account outside the exception (provider, reviewer, administrator or mixed roles) gets the same
    // generic answer and no challenge. Hosted web: a DOC-only account is refused before any challenge exists.
    if ((hostedDoc && !passwordOnly) || (!passwordOnly && refuseAccount?.(account))) return { status: "invalid" };
    const token = newToken();
    const createdAt = clock();
    await store.pruneSessions(createdAt);
    if (passwordOnly) {
      if (!accountIsActive(account, createdAt) || (workstationOnly && !store.isDemoFacilityOfficer(account)) || account.credential.revision !== verifiedRevision) {
        return { status: "invalid" };
      }
      const started = await store.startWorkstationSession({
        tokenHash: tokenDigest(token), accountId: account.id, revision: verifiedRevision, workstationOnly: true,
        createdAt, lastActivityAt: createdAt, ...(hostedDoc && { workstationGrantHash: tokenDigest(workstationGrant) }),
      }, isToken(previousToken) ? tokenDigest(previousToken) : null);
      // The store refuses a hosted session whose grant was revoked or expired before the session could be recorded.
      if (started === false) return { status: "workstation" };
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
    if (!authenticator || !isToken(token)) return null;
    const now = clock();
    const hash = tokenDigest(token);
    const challenge = await store.findChallenge(hash, now);
    if (!validChallenge(challenge, now)) return null;
    // Hosted web: the account rule is judged again on its current assignments. A challenge whose account became
    // DOC-only after the password step is discarded without revealing its setup key.
    if (refuseAccount?.(challenge.account)) {
      await store.deleteChallenge(hash);
      return null;
    }
    return {
      setupKey: challenge.setupCiphertext ? authenticator.setupKey(challenge.accountId, challenge.setupCiphertext) : null,
      expiresIn: +challenge.expiresAt - +now,
    };
  }

  async function verifyFactor({ token, code, method, previousToken }) {
    if (!authenticator || !isToken(token)) return { status: "expired" };
    const hash = tokenDigest(token);
    return store.withChallenge(hash, clock, async (challenge, records) => {
      const now = clock();
      if (!validChallenge(challenge, now)) return { status: "expired" };
      // Hosted web: judged again inside the transaction that would complete the challenge, on the account and current
      // assignments read under the challenge and credential locks. A refused account changes no credential, uses no
      // recovery code and gets no session; the challenge is discarded.
      if (refuseAccount?.(challenge.account)) {
        await records.discard(challenge);
        return { status: "expired" };
      }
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
      ? ((workstationOnly && store.isDemoFacilityOfficer(account)) || !!passwordOnlyAccount?.(account)) && workstationGrantCurrent(session, now, hostedDoc)
      : !!authenticator && !!account?.credential?.confirmedAt && !refuseAccount?.(account);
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
    isDemo, workstationOnly, mixedWorkstation: exception === "local-demo", hostedDoc, refusesAccounts: !!refuseAccount, start, inspectChallenge, verifyFactor, readSession,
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
