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
//
// Approval (PRD sections 12 and 23) is the participant's explicit consent to the exact saved version: in the same
// locked transaction the draft becomes APPROVED (locked) and one open consent records that revision, a digest of the
// recipient, topic and text, and the original 24-hour window to enter facility review. Approval needs what starting a
// question needs (a shown, eligible program and the participant's question permission), so nothing is approved that
// could not be submitted at that moment; staff submission checks everything again. Make changes revokes an unused
// approval before the text can be edited. Both lock the draft row FOR UPDATE, as facility staff submission does, so
// whichever completes first wins and the other sees the result. A submitted question never changes here.
import { liveSession } from "../auth/database-store.js";
import { CONSENT_WINDOW_MS, consentUsable, contentDigest } from "../inquiries/consent.js";
import { loadSubmissionPermissions } from "../capabilities/effective.js";
import { publishedListingWhere } from "../catalog/database-catalog.js";
import { providerInteractions } from "../provider/representation.js";
import { PARTICIPANT_DELIVERY_SELECT, participantDelivery } from "../delivery/rules.js";
import { withdrawBeforeDelivery } from "../delivery/service.js";

const draftFields = { id: true, correctsId: true, programLocationId: true, topic: true, question: true, revision: true, status: true, createdAt: true, lastEditedAt: true };
// A participant's question row with its open approval (if any) and, once submitted, its review times, status and the
// DOC review decision's outcome, reason and time (never the reviewer's identity or the access log).
const questionFields = {
  ...draftFields,
  consents: { where: { status: "APPROVED" }, select: { id: true, approvedAt: true, expiresAt: true, draftRevision: true }, take: 1 },
  reviewItem: { select: { submittedAt: true, reviewDueAt: true, status: true, decision: { select: { outcome: true, reason: true, decidedAt: true } }, ...PARTICIPANT_DELIVERY_SELECT } },
};
const shaped = (row) => {
  if (!row) return null;
  const { consents, reviewItem, ...draft } = row;
  const review = reviewItem && { submittedAt: reviewItem.submittedAt, reviewDueAt: reviewItem.reviewDueAt, status: reviewItem.status, decision: reviewItem.decision ?? null, withdrawal: reviewItem.withdrawal ?? null, delivery: participantDelivery(reviewItem) };
  return { ...draft, consent: consents?.[0] ?? null, review: review ?? null };
};
// Every question row the participant still has: an editable draft, an approved question or one awaiting DOC review.
const ACTIVE = { not: "DISCARDED" };
const openQuestion = {
  status: ACTIVE,
  NOT: { reviewItem: { is: { OR: [
    { status: "RETURNED_FOR_CORRECTION" }, { withdrawal: { isNot: null } },
    { delivery: { inboxItem: { withdrawal: { closedAt: { not: null } } } } },
  ] } } },
};

// Why a new question cannot be started for this program right now, or null. Read inside the caller's transaction.
// `catalogNow` judges listing freshness with the catalog's clock (the same reading the page used); `now` judges provider
// representation. Program-location rows are share-locked so a participation or channel change waits or is ordered first.
export async function programProblem(tx, programLocationId, { now, catalogNow }) {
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
export async function permissionBlockers(tx, accountId) {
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

// The participant's own question row, whatever its stage (never a discarded one), locked for update. Callers decide by
// its status after every lock is held.
const lockOwnDraft = (tx, accountId, draftId) => tx.$queryRaw`
  SELECT id FROM participant_inquiry_drafts
  WHERE id = ${draftId}::uuid AND account_id = ${accountId}::uuid AND status <> 'DISCARDED'
  FOR UPDATE
`;

// The program-location row and the participant's capability rows, share-locked. Approval takes these BEFORE its
// decision reading, so a wait for a program or permission change can never leave the decision with an earlier time.
const lockProgramPlace = (tx, programLocationId) => tx.$queryRaw`
  SELECT id FROM program_locations WHERE id = ${programLocationId}::uuid FOR SHARE
`;
const lockCapabilities = (tx, accountId) => tx.$queryRaw`
  SELECT capability.id FROM participant_capabilities AS capability
  JOIN participant_profiles AS profile ON profile.id = capability.participant_profile_id
  WHERE profile.account_id = ${accountId}::uuid FOR SHARE OF capability
`;

// The question's open approval, locked for update after the draft row (the order staff submission also uses).
const lockOpenConsent = async (tx, draftId) => (await tx.$queryRaw`
  SELECT id, expires_at AS "expiresAt" FROM participant_inquiry_consents
  WHERE draft_id = ${draftId}::uuid AND status = 'APPROVED'
  FOR UPDATE
`)[0] ?? null;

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
      return (await db.participantInquiryDraft.findMany({
        where: { accountId, status: ACTIVE }, orderBy: [{ lastEditedAt: "desc" }, { id: "desc" }], select: questionFields,
      })).map(shaped);
    },
    // One of this participant's questions (draft, approved or awaiting review), or null (also for another
    // participant's or a discarded draft).
    async getDraft(accountId, draftId) {
      const db = await getClient();
      return shaped(await db.participantInquiryDraft.findFirst({ where: { id: draftId, accountId, status: ACTIVE }, select: questionFields }));
    },
    async openDraftFor(accountId, programLocationId) {
      const db = await getClient();
      return shaped(await db.participantInquiryDraft.findFirst({ where: { accountId, programLocationId, ...openQuestion }, select: questionFields }));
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
    async startDraft({ tokenHash, accountId, programLocationId, topic, question, clock, correctsId = null }) {
      try {
        return await serializable(async (tx) => {
          // Locks (these may wait).
          await lockStart(tx, accountId, programLocationId);
          await lockSession(tx, tokenHash);
          if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
          if (correctsId) {
            const original = await tx.participantInquiryDraft.findFirst({
              where: { id: correctsId, accountId, programLocationId, status: "SUBMITTED", reviewItem: { status: "RETURNED_FOR_CORRECTION" } },
              select: { topic: true, question: true, corrections: { where: { status: ACTIVE }, select: { id: true }, take: 1 } },
            });
            if (!original) return { status: "missing" };
            if (original.corrections.length) return { status: "exists", draft: original.corrections[0] };
            topic = original.topic;
            question = original.question;
          }
          const existing = await tx.participantInquiryDraft.findFirst({ where: { accountId, programLocationId, ...openQuestion }, select: draftFields });
          if (existing) return { status: "exists", draft: existing };
          const problem = await startProblem(tx, { accountId, programLocationId, ...readClock(clock) });
          if (problem) return problem;
          // The write decision, with a reading taken after every lock was granted.
          const { now, catalogNow } = readClock(clock);
          if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
          const late = await programProblem(tx, programLocationId, { now, catalogNow });
          if (late) return { status: "program", reason: late };
          const draft = await tx.participantInquiryDraft.create({
            data: { accountId, programLocationId, topic, question, correctsId, revision: 1, createdAt: now, lastEditedAt: now },
            select: draftFields,
          });
          await touch(tx, tokenHash, now);
          return { status: "created", draft };
        });
      } catch (error) {
        if (error?.code === "P2002") {
          const draft = await (await getClient()).participantInquiryDraft.findFirst({ where: { accountId, programLocationId, ...openQuestion }, select: draftFields });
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
        if (current.status !== "DRAFT") return { status: "locked", draft: current };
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
        if (current.status !== "DRAFT") return { status: "locked", draft: current };
        if (current.revision !== revision) return { status: "stale", draft: current };
        await tx.participantInquiryDraft.update({ where: { id: draftId }, data: { status: "DISCARDED", discardedAt: now, revision: current.revision + 1 } });
        await touch(tx, tokenHash, now);
        return { status: "discarded", draft: current };
      });
    },
    // The participant approves the exact saved version shown on the final review page (`revision`). The draft becomes
    // APPROVED (locked) at the next revision and one open consent records that revision, a digest of the recipient,
    // topic and text, the approval time and the original 24-hour window. An approval whose window has passed is marked
    // EXPIRED and replaced by this fresh one; the text is unchanged, so the participant approves it again knowingly.
    // Statuses: "approved", "already" (an approval is still usable), "stale" (the page showed another revision),
    // "submitted", "unavailable" (the listing is not shown), "program" / "permission" (as for a new question),
    // "session" or "missing".
    async approve({ tokenHash, accountId, draftId, revision, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        const open = await lockOpenConsent(tx, draftId);
        // The draft's program never changes, so its row can be locked now, with the participant's capability: every
        // lock the decision depends on is held before the decision reading below.
        const { programLocationId } = await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: { programLocationId: true } });
        await lockProgramPlace(tx, programLocationId);
        await lockCapabilities(tx, accountId);
        // The write decision, with a reading taken after every lock was granted. Session limits, listing freshness and
        // provider representation are all judged at it (again on every retry).
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: draftFields });
        if (current.status === "SUBMITTED") return { status: "submitted", draft: current };
        if (current.revision !== revision) return { status: "stale", draft: current };
        if (current.status === "APPROVED" && open && consentUsable(open, now)) return { status: "already", draft: current };
        if (!await stillVisible(tx, current.programLocationId, catalogNow)) return { status: "unavailable", draft: current };
        const problem = await startProblem(tx, { accountId, programLocationId: current.programLocationId, now, catalogNow });
        if (problem) return { ...problem, draft: current };
        if (open) {
          const { count } = await tx.participantInquiryConsent.updateMany({ where: { id: open.id, status: "APPROVED" }, data: { status: "EXPIRED", endedAt: now } });
          if (count !== 1) throw Object.assign(new Error("The open approval changed under its lock."), { code: "P2034" });
        }
        const draft = await tx.participantInquiryDraft.update({
          where: { id: draftId }, data: { status: "APPROVED", revision: current.revision + 1 }, select: draftFields,
        });
        const consent = await tx.participantInquiryConsent.create({
          data: {
            draftId, accountId, programLocationId: draft.programLocationId, draftRevision: draft.revision, topic: draft.topic,
            contentDigest: contentDigest(draft), approvedAt: now, expiresAt: new Date(+now + CONSENT_WINDOW_MS),
          },
          select: { id: true, approvedAt: true, expiresAt: true, draftRevision: true },
        });
        await touch(tx, tokenHash, now);
        return { status: "approved", draft: { ...draft, consent, review: null } };
      });
    },
    // Make changes: revokes an unused approval and returns the question to an editable draft with the same text, at the
    // next revision. It acts only on the exact approval the participant's page showed (`consentId`), compared under the
    // locks: a page left open on an earlier approval can never revoke a newer one. An approval whose window had already
    // passed is recorded as EXPIRED rather than revoked. A question already entered into review is never changed here.
    // Statuses: "reopened", "stale" (the open approval is not the one the page showed), "editable" (it was already a
    // draft), "submitted", "session" or "missing".
    async makeChanges({ tokenHash, accountId, draftId, consentId, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        const open = await lockOpenConsent(tx, draftId);
        // The write decision, with a reading taken after every lock was granted.
        const { now } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: draftFields });
        if (current.status === "SUBMITTED") return { status: "submitted", draft: current };
        if (current.status === "DRAFT") return { status: "editable", draft: current };
        if (!open || open.id !== consentId) return { status: "stale", draft: current };
        let revoked = false;
        if (open) {
          revoked = consentUsable(open, now);
          const { count } = await tx.participantInquiryConsent.updateMany({
            where: { id: open.id, status: "APPROVED" }, data: { status: revoked ? "REVOKED" : "EXPIRED", endedAt: now },
          });
          if (count !== 1) throw Object.assign(new Error("The open approval changed under its lock."), { code: "P2034" });
        }
        const draft = await tx.participantInquiryDraft.update({
          where: { id: draftId }, data: { status: "DRAFT", revision: current.revision + 1 }, select: draftFields,
        });
        await touch(tx, tokenHash, now);
        return { status: "reopened", revoked, draft };
      });
    },

    // Withdraw: the participant takes back a question that was entered into DOC review and has not been delivered. See
    // withdrawBeforeDelivery (src/delivery/service.js) for the locks and the statuses: "withdrawn", "already", "delivered",
    // "decided", plus "unsubmitted" (not yet in DOC review: use Make changes), "session" and "missing".
    async withdraw({ inboxId, tokenHash, accountId, draftId, clock }) {
      return serializable(async (tx) => {
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        const current = await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: { status: true } });
        if (current.status !== "SUBMITTED") return { status: "unsubmitted" };
        // The review item and delivery locks are taken inside; the reading and the session check come after them.
        let now = null;
        const readNow = async () => {
          const reading = readClock(clock).now;
          if (!await liveSession(tx, { tokenHash, accountId, now: reading })) return null;
          now = reading;
          return reading;
        };
        const outcome = await withdrawBeforeDelivery(tx, { kind: "INQUIRY", draftId, accountId, readNow, inboxId });
        if (["requested", "withdrawn"].includes(outcome.status)) await touch(tx, tokenHash, now);
        return { ...outcome, draft: shaped(await tx.participantInquiryDraft.findUnique({ where: { id: draftId }, select: questionFields })) };
      });
    },
  };
}
