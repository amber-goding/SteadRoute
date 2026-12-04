import { hashParticipantPassword, isToken, newToken, tokenDigest, validParticipantPassword, verifyParticipantPassword } from "./secrets.js";
import { DEMO_ENROLLMENT_STAFF_ID, DEMO_FACILITIES } from "./demo-store.js";

const sessionMs = 15 * 60_000;

export async function createDemoEnrollmentStaff(store, password, { clock = () => Date.now() } = {}) {
  const credential = await hashParticipantPassword(password);
  const sessions = new Map();
  let checking = false;

  return {
    async signIn(candidate, ip) {
      const window = new Date(Math.floor(clock() / sessionMs) * sessionMs);
      if (!await store.consumeAttempt(tokenDigest(`demo-enrollment-staff:${ip}`), window, 8)) return null;
      if (!validParticipantPassword(candidate) || checking) return null;
      checking = true;
      let verified;
      try {
        verified = await verifyParticipantPassword(candidate, credential);
      } finally {
        checking = false;
      }
      if (!verified) return null;
      const now = clock();
      for (const [key, expires] of sessions) {
        if (expires <= now) sessions.delete(key);
      }
      const token = newToken();
      sessions.set(tokenDigest(token), now + sessionMs);
      return token;
    },
    read(token) {
      if (!isToken(token)) return null;
      const key = tokenDigest(token);
      if (sessions.get(key) > clock()) return { id: DEMO_ENROLLMENT_STAFF_ID, facilityId: DEMO_FACILITIES[0].id };
      sessions.delete(key);
      return null;
    },
    signOut(token) {
      if (isToken(token)) sessions.delete(tokenDigest(token));
    },
  };
}
