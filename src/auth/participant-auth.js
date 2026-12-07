import { isToken, newToken, tokenDigest, validParticipantPassword, verifyParticipantPassword } from "./secrets.js";

export const IDLE_MS = 5 * 60_000;
export const ABSOLUTE_MS = 2 * 60 * 60_000;
export const WARNING_MS = 60_000;
const ATTEMPT_WINDOW = 15 * 60_000;
const FACILITY_ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function cleanDocNumber(docNumber) {
  return typeof docNumber === "string" && docNumber.length <= 32 && !/[\x00-\x1f\x7f]/.test(docNumber)
    ? docNumber.trim() : "";
}

export function eligible(account, facility) {
  return account?.status === "ACTIVE" && account.category === "PARTICIPANT" && !!account.activatedAt &&
    !!facility && facility.status === "ACTIVE" && facility.agency.status === "ACTIVE" &&
    account.issuingAgencyId === facility.agency.id && account.currentFacilityId === facility.id;
}

export function sessionLimit(session) {
  return Math.min(+session.lastActivityAt + IDLE_MS, +session.createdAt + ABSOLUTE_MS);
}

export function createParticipantAuth(store, { clock = () => new Date(), isDemo = false } = {}) {
  let verifications = 0;

  async function findFacility(id) {
    if (!FACILITY_ID.test(id)) return null;
    const facility = await store.findFacility(id.toLowerCase());
    return facility?.status === "ACTIVE" && facility.agency.status === "ACTIVE" ? facility : null;
  }

  async function signIn({ facility, docNumber, password, ip }) {
    const now = clock();
    const doc = cleanDocNumber(docNumber);
    const windowStart = new Date(Math.floor(+now / ATTEMPT_WINDOW) * ATTEMPT_WINDOW);
    if (!await store.consumeAttempt(tokenDigest(`network:${ip}`), windowStart, 60)) {
      return { status: "limited" };
    }
    if (!doc || !validParticipantPassword(password)) return { status: "invalid" };
    if (!await store.consumeAttempt(tokenDigest(`participant:${facility.agency.id}:${doc}`), windowStart, 8)) {
      return { status: "limited" };
    }
    // Bound simultaneous memory-hard checks per app process.
    if (verifications >= 4) return { status: "limited" };
    verifications += 1;
    let account;
    let passwordHash;
    let verified;
    try {
      account = await store.findAccount(facility.agency.id, doc);
      passwordHash = eligible(account, facility) ? account.passwordHash : null;
      verified = await verifyParticipantPassword(password, passwordHash);
    } finally {
      verifications -= 1;
    }
    if (!verified) return { status: "invalid" };
    const token = newToken();
    const createdAt = clock();
    const session = { tokenHash: tokenDigest(token), accountId: account.id, facilityId: facility.id, createdAt, lastActivityAt: createdAt };
    if (!await store.createSession(session, passwordHash)) return { status: "invalid" };
    return { status: "ok", token };
  }

  async function readSession(token) {
    if (!isToken(token)) return null;
    const tokenHash = tokenDigest(token);
    const session = await store.findSession(tokenHash);
    if (!session) return null;
    const now = clock();
    const expiresAt = sessionLimit(session);
    if (expiresAt <= +now) return null;
    if (!eligible(session.account, session.facility)) {
      await store.deleteSession(tokenHash);
      return null;
    }
    return {
      facility: session.facility,
      accountId: session.account.id,
      expiresIn: expiresAt - +now,
      absoluteFirst: +session.createdAt + ABSOLUTE_MS <= +session.lastActivityAt + IDLE_MS,
    };
  }

  async function continueSession(token) {
    if (!await readSession(token)) return false;
    const now = clock();
    return store.touchSession(tokenDigest(token), {
      now,
      idleAfter: new Date(+now - IDLE_MS),
      createdAfter: new Date(+now - ABSOLUTE_MS),
    });
  }

  return {
    isDemo,
    // The clock that decides session expiry, shared with changes that must be judged at the same time.
    now: () => clock(),
    findFacility,
    listDemoFacilities: () => isDemo ? store.listDemoFacilities() : [],
    signIn,
    readSession,
    continueSession,
    async signOut(token) {
      if (isToken(token)) await store.deleteSession(tokenDigest(token));
    },
  };
}
