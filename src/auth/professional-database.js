import { PROFESSIONAL_IDLE_MS, PROFESSIONAL_ABSOLUTE_MS } from "./professional-auth.js";

function accountFields(now) {
  return {
    id: true, category: true, status: true, activatedAt: true, emailVerifiedAt: true, displayName: true, isFictional: true,
    accessAssignments: {
      where: {
        status: "ACTIVE", grantedAt: { lte: now },
        AND: [
          { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
          { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
          { OR: [
            { scopeType: { not: "FACILITY" } },
            { facility: { status: "ACTIVE", agency: { status: "ACTIVE" } } },
          ] },
        ],
      },
      select: { id: true, permissionGroup: true, scopeType: true, facilityId: true, organizationId: true, programId: true },
      orderBy: { id: "asc" },
    },
  };
}

function principal(row, credential) {
  const { accessAssignments: assignments, ...account } = row;
  return { ...account, assignments, credential };
}

function toRecord(row) {
  if (!row) return null;
  const { credential: { account, ...credential }, ...record } = row;
  return { ...record, account: principal(account, credential) };
}

function accountInclude(now) {
  return { credential: { include: { account: { select: accountFields(now) } } } };
}

// A session also carries its hosted DOC workstation grant (if any), so every read can judge the grant's expiry.
function sessionInclude(now) {
  return { ...accountInclude(now), workstationGrant: { select: { expiresAt: true } } };
}

export function createProfessionalDatabaseStore(getClient, consumeAttempt) {
  return {
    consumeAttempt,
    // Returns false, recording nothing, when a hosted DOC session's workstation grant is no longer current. The grant is
    // locked for the insert, so a concurrent revocation either waits for this session (and then ends it with the grant)
    // or wins first (and this session is refused).
    async startWorkstationSession(session, previousHash) {
      const db = await getClient();
      return db.$transaction(async (tx) => {
        if (session.workstationGrantHash) {
          const [grant] = await tx.$queryRaw`
            SELECT expires_at AS "expiresAt" FROM hosted_workstation_grants WHERE token_hash = ${session.workstationGrantHash} FOR SHARE`;
          if (!grant || !(new Date(grant.expiresAt) > session.createdAt)) return false;
        }
        if (previousHash) await tx.professionalSession.deleteMany({ where: { tokenHash: previousHash } });
        await tx.professionalSession.create({ data: session });
        return true;
      });
    },
    async findAccount(email, now) {
      const db = await getClient();
      const row = await db.account.findUnique({
        where: { organizationalEmail: email }, select: { ...accountFields(now), professionalCredential: true },
      });
      if (!row) return null;
      const { professionalCredential, ...record } = row;
      return principal(record, professionalCredential);
    },

    async createChallenge(data) {
      const db = await getClient();
      await db.professionalChallenge.deleteMany({ where: { expiresAt: { lte: data.createdAt } } });
      await db.professionalChallenge.create({ data });
    },
    async findChallenge(tokenHash, now) {
      const db = await getClient();
      return toRecord(await db.professionalChallenge.findUnique({ where: { tokenHash }, include: accountInclude(now) }));
    },
    async deleteChallenge(tokenHash) {
      const db = await getClient();
      await db.professionalChallenge.deleteMany({ where: { tokenHash } });
    },
    async withChallenge(tokenHash, clock, work) {
      const db = await getClient();
      return db.$transaction(async (tx) => {
        // Lock the credential across challenges so parallel submissions
        // cannot use the same authenticator step or recovery code twice.
        await tx.$queryRaw`
          SELECT credential.account_id FROM professional_credentials AS credential
          JOIN professional_challenges AS challenge USING (account_id)
          WHERE challenge.token_hash = ${tokenHash}
          FOR UPDATE OF credential, challenge
        `;
        const challenge = toRecord(await tx.professionalChallenge.findUnique({
          where: { tokenHash }, include: accountInclude(clock()),
        }));
        return work(challenge, {
          async hasRecoveryCode(accountId, digest) {
            const code = await tx.professionalRecoveryCode.findUnique({ where: { accountId_digest: { accountId, digest } } });
            return !!code && code.usedAt === null;
          },
          async discard() {
            await tx.professionalChallenge.delete({ where: { tokenHash } });
          },
          async reject(challenge) {
            const attempts = challenge.attempts + 1;
            await tx.professionalChallenge.update({ where: { tokenHash }, data: { attempts } });
            return attempts;
          },
          async finish({ accountId, setupCiphertext }, { step, recovery, completedAt, codes, previousHash, session }) {
            if (setupCiphertext) {
              await tx.professionalCredential.update({
                where: { accountId }, data: {
                  confirmedAt: completedAt, authenticatorCiphertext: setupCiphertext,
                  lastTotpStep: step, revision: session.revision,
                },
              });
              await tx.professionalRecoveryCode.deleteMany({ where: { accountId } });
              await tx.professionalRecoveryCode.createMany({
                data: codes.map((digest) => ({ accountId, digest, createdAt: completedAt })),
              });
            } else if (recovery) {
              await tx.professionalRecoveryCode.update({
                where: { accountId_digest: { accountId, digest: recovery } }, data: { usedAt: completedAt },
              });
            } else {
              await tx.professionalCredential.update({ where: { accountId }, data: { lastTotpStep: step } });
            }
            if (previousHash) await tx.professionalSession.deleteMany({ where: { tokenHash: previousHash } });
            await tx.professionalSession.create({ data: session });
            await tx.professionalChallenge.delete({ where: { tokenHash } });
          },
        });
      });
    },
    async findSession(tokenHash, now) {
      const db = await getClient();
      return toRecord(await db.professionalSession.findUnique({ where: { tokenHash }, include: sessionInclude(now) }));
    },
    async touchSession(tokenHash, { now, idleAfter, createdAfter }) {
      const db = await getClient();
      const { count } = await db.professionalSession.updateMany({
        where: { tokenHash, lastActivityAt: { gt: idleAfter, lte: now }, createdAt: { gt: createdAfter } },
        data: { lastActivityAt: now },
      });
      return count === 1;
    },
    async deleteSession(tokenHash) {
      const db = await getClient();
      await db.professionalSession.deleteMany({ where: { tokenHash } });
    },
    async pruneSessions(now) {
      const db = await getClient();
      await db.professionalSession.deleteMany({ where: { OR: [
        { createdAt: { lte: new Date(+now - PROFESSIONAL_ABSOLUTE_MS) } },
        { lastActivityAt: { lte: new Date(+now - PROFESSIONAL_IDLE_MS) } },
      ] } });
    },
  };
}
