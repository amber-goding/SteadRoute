import { verifiedActor } from "../auth/professional-actor.js";
import { isToken, tokenDigest } from "../auth/secrets.js";
import { StaffProblem, changed } from "./common.js";

// One transactional runner for the scoped professional services (facility staff and provider workspaces).
// Every call re-reads the signed-in account inside the transaction (verifiedActor), so account status, current
// assignments, credential revision, session limits and the sign-in method are judged where the work happens.
// A session that no longer verifies is ended, so it cannot silently resume if authority later returns.
// `passwordOnlyAccount` is required (the composition states its exception, or NO_PASSWORD_ONLY); with
// `requireWorkstationGrant` (hosted DOC address) only sessions started under a current workstation grant count.
export function createRunner({ db, passwordOnlyAccount, requireWorkstationGrant = false, clock = () => new Date() }) {
  if (typeof passwordOnlyAccount !== "function") throw new Error("The scoped services need the composition's password-only rule.");
  async function endSession(token) {
    if (isToken(token)) await db.professionalSession.deleteMany({ where: { tokenHash: tokenDigest(token) } });
  }

  async function run(token, work, options) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.$transaction(async (tx) => {
          const now = clock();
          const actor = await verifiedActor(tx, token, now, passwordOnlyAccount, { requireWorkstationGrant });
          if (!actor) throw new StaffProblem("session", "Your session ended.");
          return work(tx, actor, now);
        }, options);
      } catch (error) {
        if (error instanceof StaffProblem && error.kind === "session") await endSession(token);
        if (error.code === "P2034" && attempt < 2) continue;
        if (["P2034", "P2002"].includes(error.code)) throw changed("The request changed. Check its current status.");
        throw error;
      }
    }
  }

  return {
    read: (token, work) => run(token, work),
    atomic: (token, work) => run(token, work, { isolationLevel: "Serializable" }),
  };
}
