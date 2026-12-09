import { accountIsActive, PROFESSIONAL_ABSOLUTE_MS, PROFESSIONAL_IDLE_MS, workstationGrantCurrent } from "./professional-auth.js";
import { createProfessionalDatabaseStore } from "./professional-database.js";
import { isToken, tokenDigest } from "./secrets.js";

// Re-reads the signed-in professional inside the caller's transaction, so every protected read and
// mutation sees current account status, effective assignments, facility and agency status, credential
// revision, session limits and the sign-in method. A password-only session counts only for an account
// the composition's exception (PRD section 5) still covers, and only while the hosted DOC workstation grant it was
// started under (if any) is current. With `requireWorkstationGrant` (the hosted DOC address) the only sessions that
// count are password-only sessions started under a current grant. Returns the account, or null.
export async function verifiedActor(tx, token, now, passwordOnlyAccount, { requireWorkstationGrant = false } = {}) {
  if (typeof passwordOnlyAccount !== "function") throw new Error("verifiedActor needs the composition's password-only rule.");
  if (!isToken(token)) return null;
  const row = await createProfessionalDatabaseStore(async () => tx).findSession(tokenDigest(token), now);
  const valid = row && accountIsActive(row.account, now) && row.account.isFictional &&
    row.revision === row.account.credential.revision &&
    (row.workstationOnly
      ? passwordOnlyAccount(row.account) && workstationGrantCurrent(row, now, requireWorkstationGrant)
      : !requireWorkstationGrant && row.account.credential.confirmedAt) &&
    +row.lastActivityAt + PROFESSIONAL_IDLE_MS > +now && +row.createdAt + PROFESSIONAL_ABSOLUTE_MS > +now;
  return valid ? row.account : null;
}
