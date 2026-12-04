import { accountIsActive, PROFESSIONAL_ABSOLUTE_MS, PROFESSIONAL_IDLE_MS } from "./professional-auth.js";
import { createProfessionalDatabaseStore } from "./professional-database.js";
import { isToken, tokenDigest } from "./secrets.js";

// Re-reads the signed-in professional inside the caller's transaction, so every protected read and
// mutation sees current account status, effective assignments, facility and agency status, credential
// revision, session limits and the sign-in method. A password-only session counts only for an account
// the local-demo exception (PRD section 5) still covers. Returns the account, or null.
export async function verifiedActor(tx, token, now, passwordOnlyAccount) {
  if (!isToken(token)) return null;
  const row = await createProfessionalDatabaseStore(async () => tx).findSession(tokenDigest(token), now);
  const valid = row && accountIsActive(row.account, now) && row.account.isFictional &&
    row.revision === row.account.credential.revision &&
    (row.workstationOnly ? passwordOnlyAccount(row.account) : row.account.credential.confirmedAt) &&
    +row.lastActivityAt + PROFESSIONAL_IDLE_MS > +now && +row.createdAt + PROFESSIONAL_ABSOLUTE_MS > +now;
  return valid ? row.account : null;
}
