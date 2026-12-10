import { verifiedActor } from "../auth/professional-actor.js";
import { isToken, tokenDigest } from "../auth/secrets.js";
import { StaffProblem, changed } from "./common.js";

// One transactional runner for the scoped professional services (facility staff and provider workspaces).
// Every call re-reads the signed-in account inside the transaction (verifiedActor), so account status, current
// assignments, credential revision, session limits and the sign-in method are judged where the work happens.
// A session that no longer verifies is ended, so it cannot silently resume if authority later returns.
// `passwordOnlyAccount` is required (the composition states its exception, or NO_PASSWORD_ONLY); with
// `requireWorkstationGrant` (hosted DOC address) only sessions started under a current workstation grant count.
// `work(tx, actor, now, recheck)`: a mutation that takes row locks (which may wait) calls `recheck()` after them. It
// reads the clock again and verifies the same session again at that reading (account, assignments, session limits,
// sign-in method and workstation grant), returning { actor, now } or ending the session like the first check.

// Share-locks the workstation grant this session was started under (if any) and then the session's row, so a sign-out,
// a session replacement or the presenter's grant revocation or replacement waits for the caller's transaction or is seen
// by its `recheck()`. Take it with the caller's other locks, before `recheck()`.
//
// Order: grant, then session. Revocation and replacement (src/hosted/workstation.js) lock the grants table and delete
// the grant, whose cascade then deletes (and so locks) its sessions: grant first, session second. Taking the session
// first here could deadlock against them. So the session's grant is read without a lock, that grant is locked, and only
// then the session; the session must still name the grant that was locked, or the session is treated as ended. A grant
// already gone means revocation won before these locks: its sessions went with it, and `recheck()` refuses. A local
// session with no grant locks only its own row.
export async function lockSession(tx, token) {
  if (!isToken(token)) return;
  const hash = tokenDigest(token);
  const [named] = await tx.$queryRaw`SELECT workstation_grant_hash AS "grantHash" FROM professional_sessions WHERE token_hash = ${hash}`;
  if (!named) return; // No session: recheck() refuses.
  if (named.grantHash) {
    const grants = await tx.$queryRaw`SELECT token_hash FROM hosted_workstation_grants WHERE token_hash = ${named.grantHash} FOR SHARE`;
    if (grants.length === 0) return; // Revoked or replaced before the lock; the session went with it, and recheck() refuses.
  }
  const [locked] = await tx.$queryRaw`SELECT workstation_grant_hash AS "grantHash" FROM professional_sessions WHERE token_hash = ${hash} FOR SHARE`;
  if (locked && (locked.grantHash ?? null) !== (named.grantHash ?? null)) throw new StaffProblem("session", "Your session ended.");
}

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
          const recheck = async () => {
            const at = clock();
            const again = await verifiedActor(tx, token, at, passwordOnlyAccount, { requireWorkstationGrant });
            if (!again || again.id !== actor.id) throw new StaffProblem("session", "Your session ended.");
            return { actor: again, now: at };
          };
          return work(tx, actor, now, recheck);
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
