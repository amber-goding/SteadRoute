import { ABSOLUTE_MS, IDLE_MS } from "./participant-auth.js";
import { isToken, tokenDigest } from "./secrets.js";

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const facilityFields = { id: true, name: true, status: true, agency: { select: { id: true, name: true, status: true } } };
const identityFields = {
  id: true, category: true, status: true, activatedAt: true, issuingAgencyId: true,
  participantProfile: { select: { currentFacilityId: true } },
};

function identity(account) {
  const { participantProfile, ...record } = account;
  return { ...record, currentFacilityId: participantProfile?.currentFacilityId };
}

// Inside the caller's transaction: share-locks the participant's account and
// profile, then the session, its facility and the facility's agency, and
// reports whether the session is live at `now` (idle and absolute limits) and
// the account, current facility and agency are eligible: the same rule as
// sign-in and every session read. The locks last until the transaction ends,
// so a suspension, transfer, agency or facility status change, sign-out or
// password reset (which delete or update these rows) waits for the change or
// is ordered before it, and the check cannot go stale before the write.
// Accounts and profiles are locked first, the order enrollment and reset use.
export async function liveSession(tx, { tokenHash, accountId, now }) {
  await tx.$queryRaw`
    SELECT account.id
    FROM accounts AS account
    JOIN participant_profiles AS profile ON profile.account_id = account.id
    WHERE account.id = ${accountId}::uuid
    FOR SHARE OF account, profile
  `;
  const idleAfter = new Date(+now - IDLE_MS);
  const createdAfter = new Date(+now - ABSOLUTE_MS);
  const rows = await tx.$queryRaw`
    SELECT session.token_hash
    FROM participant_sessions AS session
    JOIN accounts AS account ON account.id = session.account_id
    JOIN participant_profiles AS profile ON profile.account_id = account.id
    JOIN facilities AS facility ON facility.id = session.facility_id
    JOIN agencies AS agency ON agency.id = facility.agency_id
    WHERE session.token_hash = ${tokenHash} AND session.account_id = ${accountId}::uuid
      AND session.last_activity_at > ${idleAfter} AND session.created_at > ${createdAfter}
      AND account.status = 'ACTIVE' AND account.category = 'PARTICIPANT' AND account.activated_at IS NOT NULL
      AND facility.status = 'ACTIVE' AND agency.status = 'ACTIVE'
      AND account.issuing_agency_id = agency.id AND profile.current_facility_id = facility.id
    FOR SHARE OF session, facility, agency
  `;
  return rows.length === 1;
}

// `staffActor(client, token, now)` (hosted DOC address only, src/services.js) verifies a signed-in staff session on the
// given client: the account, its current assignments, the session's limits and sign-in method, and the workstation
// grant. With it, staff codes can be issued from a session (participant-enrollment.js), and staff identity is taken
// from that session inside the issuing transaction, never from the request.
export function createDatabaseParticipantStore(getClient, { staffActor = null } = {}) {
  if (staffActor !== null && typeof staffActor !== "function") throw new Error("staffActor must be a session verifier.");
  return {
    // Present only when the composition supplied a verifier.
    ...(staffActor && {
      async staffActor(token, now) {
        return staffActor(await getClient(), token, now);
      },
    }),
    async enrollmentAssignment(staffId, facilityId, now) {
      const db = await getClient();
      const assignment = await db.accessAssignment.findFirst({
        where: {
          accountId: staffId, facilityId, scopeType: "FACILITY", permissionGroup: "COIII",
          status: "ACTIVE", grantedAt: { lte: now },
          AND: [
            { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
            { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
          ],
          account: { status: "ACTIVE", category: "PROFESSIONAL", activatedAt: { lte: now }, emailVerifiedAt: { lte: now } },
        },
        orderBy: { id: "asc" }, select: { id: true },
      });
      return assignment?.id;
    },
    async findFacility(id) {
      const db = await getClient();
      return db.facility.findUnique({ where: { id }, select: facilityFields });
    },
    async findAccount(issuingAgencyId, docNumber) {
      const db = await getClient();
      const account = await db.account.findUnique({
        where: { issuingAgencyId_docNumber: { issuingAgencyId, docNumber } },
        select: { ...identityFields, participantCredential: { select: { passwordHash: true } } },
      });
      if (!account) return null;
      const { participantCredential, ...record } = account;
      return { ...identity(record), passwordHash: participantCredential?.passwordHash };
    },
    async createSession(data, verifiedHash) {
      const db = await getClient();
      await db.participantSession.deleteMany({ where: {
        OR: [
          { createdAt: { lte: new Date(+data.createdAt - ABSOLUTE_MS) } },
          { lastActivityAt: { lte: new Date(+data.createdAt - IDLE_MS) } },
        ],
      } });
      // Coordinate with a concurrent password reset. A sign-in that checked
      // the retired hash cannot recreate a session after revocation.
      const inserted = await db.$executeRaw`
        INSERT INTO participant_sessions (token_hash, account_id, facility_id, created_at, last_activity_at)
        SELECT ${data.tokenHash}, account_id, ${data.facilityId}::uuid, ${data.createdAt}, ${data.lastActivityAt}
        FROM participant_credentials
        WHERE account_id = ${data.accountId}::uuid AND password_hash = ${verifiedHash}
        FOR UPDATE
      `;
      return inserted === 1;
    },
    async findSession(tokenHash) {
      const db = await getClient();
      const session = await db.participantSession.findUnique({
        where: { tokenHash },
        select: {
          createdAt: true, lastActivityAt: true,
          credential: { select: { account: { select: identityFields } } },
          facility: { select: facilityFields },
        },
      });
      if (!session) return null;
      const { credential, ...record } = session;
      return { ...record, account: identity(credential.account) };
    },
    async touchSession(tokenHash, { now, idleAfter, createdAfter }) {
      const db = await getClient();
      const result = await db.participantSession.updateMany({
        where: { tokenHash, lastActivityAt: { gt: idleAfter, lte: now }, createdAt: { gt: createdAfter } },
        data: { lastActivityAt: now },
      });
      return result.count === 1;
    },
    async deleteSession(tokenHash) {
      const db = await getClient();
      await db.participantSession.deleteMany({ where: { tokenHash } });
    },
    async listSavedPrograms(accountId) {
      const db = await getClient();
      return db.participantSavedProgram.findMany({
        where: { accountId }, orderBy: [{ savedAt: "desc" }, { id: "desc" }],
        select: { programLocationId: true, savedAt: true },
      });
    },
    // Saving and removal run in one transaction that first locks and checks
    // the live, eligible session (see liveSession), so a sign-out, expiry
    // cleanup, password reset, suspension or transfer cannot interleave with
    // the change. `now` is both the time eligibility is judged and the saved
    // time. The participant always comes from the session, never from the
    // request. The unique pair makes a repeated or simultaneous save create
    // one row.
    async saveProgram({ tokenHash, accountId, programLocationId, now }) {
      const db = await getClient();
      try {
        return await db.$transaction(async (tx) => {
          if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
          const result = await tx.participantSavedProgram.createMany({
            data: [{ accountId, programLocationId, savedAt: now }], skipDuplicates: true,
          });
          return { status: result.count === 1 ? "saved" : "exists" };
        });
      } catch (error) {
        // The program-location was removed between the visibility check and the write.
        if (error?.code === "P2003" || error?.meta?.driverAdapterError?.cause?.kind === "ForeignKeyConstraintViolation") {
          return { status: "unavailable" };
        }
        throw error;
      }
    },
    async removeSavedProgram({ tokenHash, accountId, programLocationId, now }) {
      const db = await getClient();
      return db.$transaction(async (tx) => {
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const { count } = await tx.participantSavedProgram.deleteMany({ where: { accountId, programLocationId } });
        return { status: count === 1 ? "removed" : "absent" };
      });
    },
    async consumeAttempt(key, windowStart, limit) {
      const db = await getClient();
      await db.participantSignInAttempt.deleteMany({ where: { windowStart: { lt: windowStart } } });
      // One conditional increment across all app processes. A full bucket
      // returns no row and never permits a password verification.
      const rows = await db.$queryRaw`
        INSERT INTO participant_sign_in_attempts (key, window_start, attempts)
        VALUES (${key}, ${windowStart}, 1)
        ON CONFLICT (key, window_start) DO UPDATE
        SET attempts = participant_sign_in_attempts.attempts + 1
        WHERE participant_sign_in_attempts.attempts < ${limit}
        RETURNING attempts
      `;
      return rows.length === 1;
    },
    async withEnrollmentAccount(agencyId, docNumber, work) {
      const db = await getClient();
      return db.$transaction(async (tx) => {
        // All replacements, incorrect attempts and redemptions for the
        // participant run under the same account lock. Protect current
        // facility scope from a concurrent profile transfer as well.
        await tx.$queryRaw`
          SELECT account.id
          FROM accounts AS account
          JOIN participant_profiles AS profile ON profile.account_id = account.id
          WHERE account.issuing_agency_id = ${agencyId}::uuid AND account.doc_number = ${docNumber}
          FOR UPDATE OF account, profile
        `;
        const scoped = createDatabaseParticipantStore(async () => tx);
        return work(await scoped.findAccount(agencyId, docNumber), {
          findFacility: scoped.findFacility,
          // Share-locks the issuing staff member's rows before anything about them is judged: the session row (named by
          // `staffSession`) and that account's COIII rows at this facility (the account named by `staffId`, or the
          // session's). A sign-out, workstation revocation (which deletes the session with its grant), credential
          // change, suspension, expiry edit or removal of those rows then waits for this transaction, or has already
          // committed and is seen by the reads that follow. The caller reads its decision time only after this returns
          // (participant-enrollment.js), so time spent waiting here cannot leave authority judged at an earlier instant.
          async lockStaff({ staffId = null, staffSession = null }, facilityId) {
            let accountId = staffId;
            if (staffSession !== null) {
              if (!isToken(staffSession)) return;
              const [session] = await tx.$queryRaw`
                SELECT account_id::text AS "accountId" FROM professional_sessions WHERE token_hash = ${tokenDigest(staffSession)} FOR SHARE`;
              accountId = session?.accountId ?? null;
            }
            if (typeof accountId !== "string" || !uuidPattern.test(accountId) || !uuidPattern.test(facilityId)) return;
            await tx.$queryRaw`
              SELECT id FROM access_assignments
              WHERE account_id = ${accountId}::uuid AND facility_id = ${facilityId}::uuid
                AND scope_type = 'FACILITY' AND permission_group = 'COIII'
              FOR SHARE
            `;
          },
          enrollmentAssignment: scoped.enrollmentAssignment,
          // The signed-in staff member, judged at the caller's decision time on the rows lockStaff holds. Present only
          // when the composition supplied a verifier.
          ...(staffActor && {
            async staffActor(token, now) {
              return isToken(token) ? staffActor(tx, token, now) : null;
            },
          }),
          async replaceEnrollmentCode(data) {
            await tx.participantAccessCode.updateMany({
              where: { accountId: data.accountId, endedAt: null },
              data: { endedAt: data.issuedAt, endReason: "REPLACED" },
            });
            await tx.participantAccessCode.create({ data });
          },
          activeEnrollmentCode: (accountId) => tx.participantAccessCode.findFirst({ where: { accountId, endedAt: null } }),
          async rejectEnrollmentCode(pending, now, limit) {
            const attempts = pending.attempts + 1;
            await tx.participantAccessCode.update({
              where: { id: pending.id },
              data: attempts >= limit ? { attempts, endedAt: now, endReason: "ATTEMPTS" } : { attempts },
            });
          },
          async completeEnrollment({ account, pending, passwordHash, now }) {
            const accountId = account.id;
            if (pending.purpose === "ACTIVATION") {
              await tx.account.update({ where: { id: accountId }, data: { status: "ACTIVE", activatedAt: now } });
              await tx.participantCredential.create({ data: { accountId, passwordHash } });
            } else {
              await tx.participantCredential.update({ where: { accountId }, data: { passwordHash } });
              await tx.participantSession.deleteMany({ where: { accountId } });
            }
            await tx.participantAccessCode.update({
              where: { id: pending.id }, data: { endedAt: now, endReason: "USED" },
            });
          },
        });
      });
    },
  };
}
