// Database store for participant inquiry drafts (PRD sections 13, 15 and 23).
//
// Every change runs in one Serializable transaction that first locks and checks the live, eligible participant session
// (liveSession: idle and absolute limits, account, current facility and agency), then the draft, the program and the
// participant's permission, so a sign-out, expiry, suspension, transfer, capability change or program change cannot
// interleave with the write. The participant always comes from the session, never from the request: a draft is found
// only by its ID together with the session's account, so another participant's draft is indistinguishable from one that
// does not exist.
//
// Time is judged at the write decision, not when the request arrived. Each attempt first takes every lock it needs (which
// may wait for another transaction), then reads the clocks afresh and decides with that reading: the session's idle and
// absolute limits, listing freshness and provider representation are all checked again at it, and the write uses it.
// A retry after a serialization failure starts over with new readings. The writes themselves cannot wait: the session
// row and the draft row are already locked for update, and simultaneous starts for one program queue on a transaction
// advisory lock before reading anything. So an action whose session ends while it waits changes nothing, neither the
// draft nor the session's activity time.
//
// Saving a draft writes only the draft row (and refreshes the session's activity time, because an explicit save is
// meaningful activity). It never creates a conversation, consent, review case, queue task, delivery or notification.
import { liveSession } from "../auth/database-store.js";
import { loadSubmissionPermissions } from "../capabilities/effective.js";
import { publishedListingWhere } from "../catalog/database-catalog.js";
import { providerInteractions } from "../provider/representation.js";

const draftFields = { id: true, programLocationId: true, topic: true, question: true, revision: true, createdAt: true, lastEditedAt: true };

// Why a new question cannot be started for this program right now, or null. Read inside the caller's transaction.
// `catalogNow` judges listing freshness with the catalog's clock (the same reading the page used); `now` judges provider
// representation. Program-location rows are share-locked so a participation or channel change waits or is ordered first.
async function programProblem(tx, programLocationId, { now, catalogNow }) {
  const places = await tx.$queryRaw`
    SELECT id, participation_status::text AS status, inquiries_enabled AS inquiries
    FROM program_locations WHERE id = ${programLocationId}::uuid
    FOR SHARE
  `;
  if (places.length !== 1) return "unavailable";
  const version = await tx.listingVersion.findFirst({
    where: { ...publishedListingWhere(catalogNow), programLocationId },
    select: { listingType: true },
  });
  if (!version) return "unavailable";
  const [place] = places;
  if (version.listingType === "RESEARCH" || place.status === "RESEARCH_ONLY") return "research";
  if (place.status === "PAUSED") return "paused";
  if (!place.inquiries) return "closed";
  const interactions = await providerInteractions(tx, programLocationId, now);
  if (!interactions?.available) return "no-representative";
  return null;
}

// Whether the participant may start a NEW question now: the facility setting and their own permission at their current
// facility (src/capabilities/effective.js). The capability row is share-locked so a COIII's change is ordered with this.
async function permissionBlockers(tx, accountId) {
  const profile = await tx.participantProfile.findUnique({ where: { accountId }, select: { id: true } });
  if (!profile) return ["participant-account-inactive"];
  await tx.$queryRaw`SELECT id FROM participant_capabilities WHERE participant_profile_id = ${profile.id}::uuid FOR SHARE`;
  const permissions = await loadSubmissionPermissions(tx, profile.id);
  return permissions?.inquiries.allowed ? [] : (permissions?.inquiries.blockers ?? ["participant-account-inactive"]);
}

async function startProblem(tx, { accountId, programLocationId, now, catalogNow }) {
  const program = await programProblem(tx, programLocationId, { now, catalogNow });
  if (program) return { status: "program", reason: program };
  const blockers = await permissionBlockers(tx, accountId);
  if (blockers.length) return { status: "permission", blockers };
  return null;
}

// A published listing that is current at `catalogNow`: the exact program and location can still be shown.
async function stillVisible(tx, programLocationId, catalogNow) {
  const count = await tx.listingVersion.count({
    where: { ...publishedListingWhere(catalogNow), programLocationId },
  });
  return count === 1;
}

// Locks this session's row for the activity update, before any decision, so the update never waits after the decision.
const lockSession = (tx, tokenHash) => tx.$queryRaw`
  SELECT token_hash FROM participant_sessions WHERE token_hash = ${tokenHash} FOR NO KEY UPDATE
`;

// Queues simultaneous starts by one participant for one program, so the insert never waits on another start's insert.
const lockStart = (tx, accountId, programLocationId) => tx.$queryRaw`
  SELECT pg_advisory_xact_lock(hashtext('participant-inquiry-start'), hashtext(${`${accountId}:${programLocationId}`}))::text AS locked
`;

// A fresh reading of both clocks: `now` (sessions, representation, draft times) and `catalogNow` (listing freshness).
const readClock = (clock) => ({ now: clock.now(), catalogNow: clock.catalogNow() });

const touch = (tx, tokenHash, now) => tx.$executeRaw`
  UPDATE participant_sessions SET last_activity_at = ${now} WHERE token_hash = ${tokenHash} AND last_activity_at <= ${now}
`;

const lockOwnDraft = (tx, accountId, draftId) => tx.$queryRaw`
  SELECT id FROM participant_inquiry_drafts
  WHERE id = ${draftId}::uuid AND account_id = ${accountId}::uuid AND status = 'DRAFT'
  FOR UPDATE
`;

const sameContent = (draft, { topic, question }) => draft.topic === topic && draft.question === question;

export function createDatabaseInquiryStore(getClient) {
  async function serializable(work) {
    const db = await getClient();
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.$transaction(work, { isolationLevel: "Serializable" });
      } catch (error) {
        if (error?.code === "P2034" && attempt < 2) continue;
        throw error;
      }
    }
  }

  return {
    // The participant's open drafts, most recently edited first. Discarded drafts are never listed.
    async listDrafts(accountId) {
      const db = await getClient();
      return db.participantInquiryDraft.findMany({
        where: { accountId, status: "DRAFT" }, orderBy: [{ lastEditedAt: "desc" }, { id: "desc" }], select: draftFields,
      });
    },
    // One open draft of this participant, or null (also for another participant's or a discarded draft).
    async getDraft(accountId, draftId) {
      const db = await getClient();
      return db.participantInquiryDraft.findFirst({ where: { id: draftId, accountId, status: "DRAFT" }, select: draftFields });
    },
    async openDraftFor(accountId, programLocationId) {
      const db = await getClient();
      return db.participantInquiryDraft.findFirst({ where: { accountId, programLocationId, status: "DRAFT" }, select: draftFields });
    },
    // For display only (the profile and the new-question page). The decision is made again inside startDraft.
    async startCheck({ accountId, programLocationId, now, catalogNow }) {
      const db = await getClient();
      return db.$transaction(async (tx) => (await startProblem(tx, { accountId, programLocationId, now, catalogNow })) ?? { status: "ok" });
    },
    // Program-side availability alone (no participant), for display.
    async programCheck({ programLocationId, now, catalogNow }) {
      const db = await getClient();
      return db.$transaction(async (tx) => programProblem(tx, programLocationId, { now, catalogNow }));
    },
    // Starts a new draft. An open draft for the same program is returned instead of a second one (also when a
    // simultaneous request created it first).
    // `clock` is { now(), catalogNow() }; it is read after the locks on every attempt.
    async startDraft({ tokenHash, accountId, programLocationId, topic, question, clock }) {
      try {
        return await serializable(async (tx) => {
          // Locks (these may wait).
          await lockStart(tx, accountId, programLocationId);
          await lockSession(tx, tokenHash);
          if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
          const existing = await tx.participantInquiryDraft.findFirst({ where: { accountId, programLocationId, status: "DRAFT" }, select: draftFields });
          if (existing) return { status: "exists", draft: existing };
          const problem = await startProblem(tx, { accountId, programLocationId, ...readClock(clock) });
          if (problem) return problem;
          // The write decision, with a reading taken after every lock was granted.
          const { now, catalogNow } = readClock(clock);
          if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
          const late = await programProblem(tx, programLocationId, { now, catalogNow });
          if (late) return { status: "program", reason: late };
          const draft = await tx.participantInquiryDraft.create({
            data: { accountId, programLocationId, topic, question, revision: 1, createdAt: now, lastEditedAt: now },
            select: draftFields,
          });
          await touch(tx, tokenHash, now);
          return { status: "created", draft };
        });
      } catch (error) {
        if (error?.code === "P2002") {
          const draft = await (await getClient()).participantInquiryDraft.findFirst({ where: { accountId, programLocationId, status: "DRAFT" }, select: draftFields });
          if (draft) return { status: "exists", draft };
        }
        throw error;
      }
    },
    // Saves a change to the participant's own open draft, only from the revision the page showed. A repeated save of
    // what is already stored is "unchanged" and writes nothing. Editing needs the program still to be shown (a current,
    // published listing); it does not need the question permission, because a permission change never takes away a
    // saved draft (PRD section 12, submission gates).
    async saveDraft({ tokenHash, accountId, draftId, revision, topic, question, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        // The write decision, with a reading taken after every lock was granted.
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: draftFields });
        if (sameContent(current, { topic, question })) return { status: "unchanged", draft: current };
        if (current.revision !== revision) return { status: "stale", draft: current };
        if (!await stillVisible(tx, current.programLocationId, catalogNow)) return { status: "unavailable", draft: current };
        const draft = await tx.participantInquiryDraft.update({
          where: { id: draftId }, data: { topic, question, revision: current.revision + 1, lastEditedAt: now }, select: draftFields,
        });
        await touch(tx, tokenHash, now);
        return { status: "saved", draft };
      });
    },
    // Discards the participant's own open draft, only from the revision the page showed, so newer text saved from
    // another page is never discarded unseen. The row is kept as DISCARDED for its retention period and never shown.
    async discardDraft({ tokenHash, accountId, draftId, revision, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        // The write decision, with a reading taken after every lock was granted. Discarding does not depend on the listing.
        const { now } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: draftFields });
        if (current.revision !== revision) return { status: "stale", draft: current };
        await tx.participantInquiryDraft.update({ where: { id: draftId }, data: { status: "DISCARDED", discardedAt: now, revision: current.revision + 1 } });
        await touch(tx, tokenHash, now);
        return { status: "discarded", draft: current };
      });
    },
  };
}
