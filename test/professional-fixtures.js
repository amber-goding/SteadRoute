import { randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { createDemoProfessionalStore, DEMO_PROFESSIONAL_EMAIL } from "../src/auth/professional-demo.js";
import { createProfessionalAuth } from "../src/auth/professional-auth.js";

export { DEMO_PROFESSIONAL_EMAIL };

export function authenticatorCode(key, time = Date.now()) {
  return new TOTP({ secret: Secret.fromBase32(key), algorithm: "SHA1", digits: 6, period: 30 }).generate({ timestamp: +time });
}

export async function demoProfessionalFixture(consumeAttempt, password, clock, { workstationOnly = false } = {}) {
  const store = await createDemoProfessionalStore(password, consumeAttempt);
  const key = randomBytes(32);
  return { store, key, auth: createProfessionalAuth(store, { key, isDemo: true, clock, workstationOnly }) };
}
