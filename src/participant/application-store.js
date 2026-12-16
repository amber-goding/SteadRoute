// Database store for participant application drafts (PRD sections 11, 12 and 23).
//
// The participant always comes from the session, never from the request: a draft is found only by its ID together with
// the session's account, so another participant's draft is indistinguishable from one that does not exist. Nothing here
// is read by staff or provider pages.
//
// Every change runs in one Serializable transaction that first locks and checks the live, eligible participant session
// (liveSession: idle and absolute limits, account, current facility and agency), then the draft or, for a new draft, the
// program, its published form and the participant's permission. Time is judged at the write decision: each attempt takes
// every lock it needs (which may wait), then reads the clocks afresh and decides with that reading. A retry after a
// serialization failure starts over with new readings. Simultaneous starts by one participant for one program queue on
// a transaction advisory lock before reading anything, and the partial unique index refuses a second active draft
// however the requests interleave.
//
// A draft is pinned to the form version it started on. Starting needs that exact version still to be the program's
// published version (the page that offered it named it); a later publication supersedes the version without touching
// the draft, so its questions and answers never change underneath it.
//
// Saving writes only the draft row and its answers (and refreshes the session's activity time, because an explicit save
// is meaningful activity). It never creates a consent, submission, review case, queue task, delivery or notification.
//
// Planning information (PRD sections 7 and 11). The participant's own reusable fields live on their profile and are
// saved here from the planning page, from the planning revision the page showed. A draft holds its own copy ("Your
// information", the info_* columns): filled only by an explicit copy of selected fields, from the profile revision the
// page showed, or by the participant's own edits in the draft, and saved from the draft revision like answers. A profile
// change never reaches a draft. The release date and its certainty are staff-recorded: never read from a form, and only
// ever copied exactly as the profile holds them.
//
// Approval (PRD sections 11, 12 and 23) is the participant's explicit consent to the exact saved version: in the same
// locked transaction the application becomes APPROVED (locked) and one open consent records that revision, the form
// version, a digest of the recipient, confirmed information, answers and attachments, and the original 24-hour window
// to enter facility review. Approval needs what starting an application needs (a shown, eligible program with its
// published form, and the participant's application permission) and a complete application, so nothing is approved that
// could not be submitted at that moment; staff submission checks everything again. Make changes revokes an unused
// approval before anything can be edited. Approval and Make changes lock the application row FOR UPDATE, as facility
// staff submission does, so whichever completes first wins and the other sees the result. Once approved, the answers
// and information are locked by the database as well, and a submitted application never changes here.
import { currentOffer } from "../delivery/offers.js";
import { reviewDueAt } from "../inquiries/consent.js";
import { liveSession } from "../auth/database-store.js";
import { loadSubmissionPermissions } from "../capabilities/effective.js";
import { publishedListingWhere } from "../catalog/database-catalog.js";
import { providerInteractions } from "../provider/representation.js";
import { PARTICIPANT_DELIVERY_SELECT, participantDelivery } from "../delivery/rules.js";
import { withdrawBeforeDelivery } from "../delivery/service.js";
import { CONSENT_WINDOW_MS, applicationDigest, consentUsable, incompleteReasons } from "../applications/consent.js";
import { answerMap, sameAnswers } from "./application-answers.js";
import { PLANNING_FIELDS, PLANNING_KEYS, samePlanning, sameRelease } from "./planning-fields.js";

const QUESTION_SELECT = {
  id: true, position: true, questionType: true, prompt: true, helpText: true, required: true, choices: true, numberMin: true, numberMax: true, numberUnit: true,
};
const VERSION_SELECT = { id: true, versionNumber: true, status: true, publishedAt: true, supersededAt: true };
const INFO_SELECT = Object.fromEntries([...PLANNING_FIELDS.map((f) => [f.info, true]), ["infoReleaseDate", true], ["infoReleaseDateCertainty", true], ["infoConfirmedRevision", true]]);
const draftFields = { id: true, programLocationId: true, formVersionId: true, status: true, revision: true, createdAt: true, lastEditedAt: true, correctsDraftId: true, ...INFO_SELECT };
// A draft with its exact form version, that version's questions in order, and its saved answers.
const draftDetail = {
  ...draftFields,
  formVersion: { select: { ...VERSION_SELECT, questions: { orderBy: { position: "asc" }, select: QUESTION_SELECT } } },
  answers: { select: { questionId: true, answerText: true, answerNumber: true } },
  // The open approval (if any) and, once submitted, the review item's times and status (never who submitted it) with the
  // reviewer's decision (outcome, the reason written for the participant and the time; never who decided it).
  consents: { where: { status: "APPROVED" }, select: { id: true, approvedAt: true, expiresAt: true, draftRevision: true }, take: 1 },
  reviewItem: { select: { submittedAt: true, reviewDueAt: true, status: true, decision: { select: { outcome: true, reason: true, decidedAt: true } }, ...PARTICIPANT_DELIVERY_SELECT } },
  // The correction of this (returned) version, if the participant already started one.
  correction: { select: { id: true } },
};
// A draft's own information: the six fields, the release date with its certainty (null certainty: left out), and the
// revision at which the participant confirmed they reviewed it (null: not confirmed for the information as it is now).
const infoOf = (row) => ({
  values: Object.fromEntries(PLANNING_FIELDS.map((f) => [f.key, row[f.info] ?? null])),
  release: { date: row.infoReleaseDate ?? null, certainty: row.infoReleaseDateCertainty ?? null },
  confirmedRevision: row.infoConfirmedRevision ?? null,
});
const shaped = (row) => {
  if (!row) return null;
  const { formVersion, answers, consents, reviewItem, correction, ...draft } = row;
  const { questions, ...version } = formVersion;
  return { ...draft, version, questions, saved: answerMap(answers), info: infoOf(draft), consent: consents?.[0] ?? null, review: reviewItem ? { submittedAt: reviewItem.submittedAt, reviewDueAt: reviewItem.reviewDueAt, status: reviewItem.status, decision: reviewItem.decision ?? null, withdrawal: reviewItem.withdrawal ?? null, delivery: participantDelivery(reviewItem) } : null, correction: correction ?? null };
};
// The participant's reusable planning information, as the planning page and the copy read it.
const PLANNING_SELECT = { ...Object.fromEntries(PLANNING_KEYS.map((key) => [key, true])), releaseDate: true, releaseDateCertainty: true, planningRevision: true, planningUpdatedAt: true };
const planningOf = (row) => row && {
  values: Object.fromEntries(PLANNING_KEYS.map((key) => [key, row[key] ?? null])),
  release: { date: row.releaseDate ?? null, certainty: row.releaseDateCertainty },
  revision: row.planningRevision, updatedAt: row.planningUpdatedAt ?? null,
};
// The applications the participant still has as the current version of each: an editable draft, an approved application,
// one in or past DOC review, or a returned version that hasn't been corrected yet. A returned version whose correction
// exists is history, not current, and is read through getDraft and earlierVersions.
const CURRENT = { OR: [{ status: { in: ["DRAFT", "APPROVED", "SUBMITTED"] } }, { status: "RETURNED", correction: { is: null } }] };

// Why a new application can't be started for this program now, with the published form when it can. Read inside the
// caller's transaction. `catalogNow` judges listing freshness with the catalog's clock; `now` judges provider
// representation. The program-location row and its published form version are share-locked, so a channel change or a
// new publication waits for this decision or is ordered before it.
export async function applicationProgramProblem(tx, programLocationId, { now, catalogNow }) {
  const places = await tx.$queryRaw`
    SELECT id, participation_status::text AS status, applications_enabled AS applications
    FROM program_locations WHERE id = ${programLocationId}::uuid
    FOR SHARE
  `;
  if (places.length !== 1) return { problem: "unavailable" };
  const listing = await tx.listingVersion.findFirst({ where: { ...publishedListingWhere(catalogNow), programLocationId }, select: { listingType: true } });
  if (!listing) return { problem: "unavailable" };
  const [place] = places;
  if (listing.listingType === "RESEARCH" || place.status === "RESEARCH_ONLY") return { problem: "research" };
  if (place.status === "PAUSED") return { problem: "paused" };
  if (!place.applications) return { problem: "closed" };
  const interactions = await providerInteractions(tx, programLocationId, now);
  if (!interactions?.available) return { problem: "no-representative" };
  const forms = await tx.$queryRaw`
    SELECT id FROM application_form_versions WHERE program_location_id = ${programLocationId}::uuid AND status = 'PUBLISHED' FOR SHARE
  `;
  if (forms.length !== 1) return { problem: "no-form" };
  return { problem: null, formVersionId: forms[0].id };
}

// The participant's effective permission to start NEW applications: the facility setting and their own permission at
// their current facility (src/capabilities/effective.js). The capability row is share-locked so a COIII's change is
// ordered with this. It is never a condition for editing an existing draft (PRD section 12, submission gates).
export async function applicationPermissionBlockers(tx, accountId) {
  const profile = await tx.participantProfile.findUnique({ where: { accountId }, select: { id: true } });
  if (!profile) return ["participant-account-inactive"];
  await tx.$queryRaw`SELECT id FROM participant_capabilities WHERE participant_profile_id = ${profile.id}::uuid FOR SHARE`;
  const permissions = await loadSubmissionPermissions(tx, profile.id);
  return permissions?.applications.allowed ? [] : (permissions?.applications.blockers ?? ["participant-account-inactive"]);
}

async function startProblem(tx, { accountId, programLocationId, now, catalogNow }) {
  const program = await applicationProgramProblem(tx, programLocationId, { now, catalogNow });
  if (program.problem) return { status: "program", reason: program.problem };
  const blockers = await applicationPermissionBlockers(tx, accountId);
  if (blockers.length) return { status: "permission", blockers };
  return { status: "ok", formVersionId: program.formVersionId };
}

// The exact approved version a consent names, read by facility staff at submission under the locks: the application row
// at its approved revision and form version, with its questions, saved answers and information, or null when it is no
// longer in place (Make changes, a later edit or a submission). Staff submission compares its content digest and
// completeness to the consent and never displays any of it.
export async function loadApprovedVersion(tx, consent) {
  return shaped(await tx.participantApplicationDraft.findFirst({
    where: { id: consent.draftId, status: "APPROVED", revision: consent.draftRevision, programLocationId: consent.programLocationId, formVersionId: consent.formVersionId },
    select: draftDetail,
  }));
}

// The exact version a DOC review item names, read only by an eligible reviewer after the access is logged (src/staff/
// application-reviews.js): the application row the item was entered for, still locked as SUBMITTED (or RETURNED once a
// return decision is recorded), on the item's recipient and form version, with its questions, saved answers and
// information. A DRAFT or APPROVED row never matches, so a private draft can't be read through a review item.
export async function loadSubmittedVersion(tx, item) {
  return shaped(await tx.participantApplicationDraft.findFirst({
    where: { id: item.draftId, status: { in: ["SUBMITTED", "RETURNED"] }, accountId: item.accountId, programLocationId: item.programLocationId, formVersionId: item.formVersionId },
    select: draftDetail,
  }));
}

// A published listing that is current at `catalogNow`: the exact program and location can still be shown.
async function stillVisible(tx, programLocationId, catalogNow) {
  return (await tx.listingVersion.count({ where: { ...publishedListingWhere(catalogNow), programLocationId } })) === 1;
}

const lockSession = (tx, tokenHash) => tx.$queryRaw`
  SELECT token_hash FROM participant_sessions WHERE token_hash = ${tokenHash} FOR NO KEY UPDATE
`;
const lockStart = (tx, accountId, programLocationId) => tx.$queryRaw`
  SELECT pg_advisory_xact_lock(hashtext('participant-application-start'), hashtext(${`${accountId}:${programLocationId}`}))::text AS locked
`;
// The participant's profile row, before liveSession share-locks it, so two saves of one profile queue here instead of
// both holding a share lock and then both waiting to update.
const lockOwnProfile = (tx, accountId) => tx.$queryRaw`
  SELECT id FROM participant_profiles WHERE account_id = ${accountId}::uuid FOR NO KEY UPDATE
`;
// The participant's own application, whatever its stage. Callers decide by its status after every lock is held.
const lockOwnDraft = (tx, accountId, draftId) => tx.$queryRaw`
  SELECT id FROM participant_application_drafts
  WHERE id = ${draftId}::uuid AND account_id = ${accountId}::uuid AND status IN ('DRAFT', 'APPROVED', 'SUBMITTED', 'RETURNED')
  FOR UPDATE
`;
// The application's open approval, locked for update after the application row (the order staff submission also uses).
const lockOpenConsent = async (tx, draftId) => (await tx.$queryRaw`
  SELECT id, expires_at AS "expiresAt" FROM participant_application_consents
  WHERE draft_id = ${draftId}::uuid AND status = 'APPROVED'
  FOR UPDATE
`)[0] ?? null;
// The program-location row, its published form version and the participant's capability rows, share-locked. Approval
// takes these BEFORE its decision reading, so a wait for a program, form or permission change can never leave the
// decision with an earlier time.
const lockProgramPlace = (tx, programLocationId) => tx.$queryRaw`
  SELECT id FROM program_locations WHERE id = ${programLocationId}::uuid FOR SHARE
`;
const lockPublishedForm = (tx, programLocationId) => tx.$queryRaw`
  SELECT id FROM application_form_versions WHERE program_location_id = ${programLocationId}::uuid AND status = 'PUBLISHED' FOR SHARE
`;
const lockCapabilities = (tx, accountId) => tx.$queryRaw`
  SELECT capability.id FROM participant_capabilities AS capability
  JOIN participant_profiles AS profile ON profile.id = capability.participant_profile_id
  WHERE profile.account_id = ${accountId}::uuid FOR SHARE OF capability
`;
const readClock = (clock) => ({ now: clock.now(), catalogNow: clock.catalogNow() });
const touch = (tx, tokenHash, now) => tx.$executeRaw`
  UPDATE participant_sessions SET last_activity_at = ${now} WHERE token_hash = ${tokenHash} AND last_activity_at <= ${now}
`;
const row = (questionId, value) => (typeof value === "number" ? { answerText: null, answerNumber: value } : { answerText: value, answerNumber: null });

export function createDatabaseApplicationStore(getClient) {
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
  // The participant's current version for a program (or a given row): see CURRENT.
  const findActive = (client, where) => client.participantApplicationDraft.findFirst({ where: { AND: [where, CURRENT], closedAt: null }, select: draftDetail });
  // One of the participant's own rows, whatever its status (history included). Callers pass the owner in `where`.
  const findAny = (client, where) => client.participantApplicationDraft.findFirst({ where, select: draftDetail });

  return {
    // The participant's applications, most recently edited first, each with its form version's questions and answers.
    async listDrafts(accountId) {
      const db = await getClient();
      return (await db.participantApplicationDraft.findMany({
        where: { accountId, ...CURRENT }, orderBy: [{ lastEditedAt: "desc" }, { id: "desc" }], select: draftDetail,
      })).map(shaped);
    },
    // One of this participant's applications, whatever its stage (a returned earlier version included), or null (also for
    // another participant's).
    async getDraft(accountId, draftId) {
      return shaped(await findAny(await getClient(), { id: draftId, accountId }));
    },
    // The earlier versions this application corrects, oldest first: each with when it entered DOC review and the
    // decision on it (outcome, the reason written for the participant, the time). Follows the correction links back from
    // the given application; only the participant's own rows. No answers or information are read.
    async earlierVersions(accountId, draftId) {
      const db = await getClient();
      const versions = [];
      let next = (await db.participantApplicationDraft.findFirst({ where: { id: draftId, accountId }, select: { correctsDraftId: true } }))?.correctsDraftId ?? null;
      while (next && versions.length < 25) {
        const row = await db.participantApplicationDraft.findFirst({
          where: { id: next, accountId },
          select: { id: true, correctsDraftId: true, formVersion: { select: { versionNumber: true } }, reviewItem: { select: { submittedAt: true, status: true, decision: { select: { outcome: true, reason: true, decidedAt: true } } } } },
        });
        if (!row) break;
        versions.unshift({ id: row.id, formVersion: row.formVersion.versionNumber, submittedAt: row.reviewItem?.submittedAt ?? null, decision: row.reviewItem?.decision ?? null });
        next = row.correctsDraftId;
      }
      return versions.map((v, index) => ({ ...v, number: index + 1 }));
    },
    async openDraftFor(accountId, programLocationId) {
      return shaped(await findActive(await getClient(), { accountId, programLocationId }));
    },
    // The program-location's published form with its questions in order, or null. For display only.
    async publishedForm(programLocationId) {
      const db = await getClient();
      return db.applicationFormVersion.findFirst({
        where: { programLocationId, status: "PUBLISHED" },
        select: { ...VERSION_SELECT, questions: { orderBy: { position: "asc" }, select: QUESTION_SELECT } },
      });
    },
    // For display only (the profile and the start page). The decision is made again inside startDraft.
    async startCheck({ accountId, programLocationId, now, catalogNow }) {
      const db = await getClient();
      return db.$transaction((tx) => startProblem(tx, { accountId, programLocationId, now, catalogNow }));
    },
    // Program-side availability alone (no participant), for display: the problem or null.
    async programCheck({ programLocationId, now, catalogNow }) {
      const db = await getClient();
      return (await db.$transaction((tx) => applicationProgramProblem(tx, programLocationId, { now, catalogNow }))).problem;
    },
    // Starts a new draft on `formVersionId`, the published version the start page showed. Statuses: "created", "exists"
    // (an active application for this program already exists, also when a simultaneous request created it first),
    // "form-changed" (another version is published now; nothing was started), "program", "permission" or "session".
    async startDraft({ tokenHash, accountId, programLocationId, formVersionId, clock }) {
      try {
        return await serializable(async (tx) => {
          // Locks (these may wait).
          await lockStart(tx, accountId, programLocationId);
          await lockSession(tx, tokenHash);
          if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
          const existing = await findActive(tx, { accountId, programLocationId });
          if (existing) return { status: "exists", draft: shaped(existing) };
          const first = await startProblem(tx, { accountId, programLocationId, ...readClock(clock) });
          if (first.status !== "ok") return first;
          // The write decision, with a reading taken after every lock was granted.
          const { now, catalogNow } = readClock(clock);
          if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
          const late = await applicationProgramProblem(tx, programLocationId, { now, catalogNow });
          if (late.problem) return { status: "program", reason: late.problem };
          if (late.formVersionId !== formVersionId) return { status: "form-changed", formVersionId: late.formVersionId };
          const created = await tx.participantApplicationDraft.create({
            data: { accountId, programLocationId, formVersionId, revision: 1, createdAt: now, lastEditedAt: now }, select: { id: true },
          });
          await touch(tx, tokenHash, now);
          return { status: "created", draft: shaped(await findAny(tx, { id: created.id })) };
        });
      } catch (error) {
        if (error?.code === "P2002") {
          const draft = await findActive(await getClient(), { accountId, programLocationId });
          if (draft) return { status: "exists", draft: shaped(draft) };
        }
        throw error;
      }
    },
    // Saves the participant's answers to their own draft, only from the revision the page showed. `answers` is a Map of
    // question ID to value for every answered question of the draft's form version (blank answers are absent and are
    // removed). Editing needs the program still to be shown, because the page names it; it never needs the application
    // permission, the application setting or a currently published form (PRD section 12: capability changes do not
    // erase drafts). An approved or submitted application is locked: "locked" writes nothing (Make changes comes first).
    // Statuses: "saved", "unchanged", "stale", "unavailable", "locked", "missing" or "session".
    async saveDraft({ tokenHash, accountId, draftId, revision, answers, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        // The write decision, with a reading taken after every lock was granted.
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = shaped(await findAny(tx, { id: draftId }));
        if (current.status !== "DRAFT") return { status: "locked", draft: current };
        if (sameAnswers(current.saved, answers)) return { status: "unchanged", draft: current };
        if (current.revision !== revision) return { status: "stale", draft: current };
        if (!await stillVisible(tx, current.programLocationId, catalogNow)) return { status: "unavailable", draft: current };
        const known = new Set(current.questions.map((q) => q.id));
        if ([...answers.keys()].some((id) => !known.has(id))) throw new Error("An answer names a question outside the draft's form version.");
        for (const q of current.questions) {
          const before = current.saved.get(q.id) ?? null;
          const after = answers.get(q.id) ?? null;
          if (before === after) continue;
          const key = { draftId_questionId: { draftId, questionId: q.id } };
          if (after === null) await tx.participantApplicationAnswer.delete({ where: key });
          else if (before === null) await tx.participantApplicationAnswer.create({ data: { draftId, questionId: q.id, ...row(q.id, after) } });
          else await tx.participantApplicationAnswer.update({ where: key, data: row(q.id, after) });
        }
        await tx.participantApplicationDraft.update({ where: { id: draftId }, data: { revision: current.revision + 1, lastEditedAt: now } });
        await touch(tx, tokenHash, now);
        return { status: "saved", draft: shaped(await findAny(tx, { id: draftId })) };
      });
    },

    // The participant's own planning information, or null.
    async readPlanning(accountId) {
      const db = await getClient();
      return planningOf(await db.participantProfile.findUnique({ where: { accountId }, select: PLANNING_SELECT }));
    },
    // Saves the participant's own planning fields (`values`: key -> value or null) from the planning revision the page
    // showed. The release date is never written here. No draft is read or changed. Statuses: "saved", "unchanged",
    // "stale" or "session" (each with `planning`, the information now saved, except "session").
    async savePlanning({ tokenHash, accountId, revision, values, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        await lockOwnProfile(tx, accountId);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        // The write decision, with a reading taken after every lock was granted.
        const now = clock.now();
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = planningOf(await tx.participantProfile.findUnique({ where: { accountId }, select: PLANNING_SELECT }));
        if (samePlanning(current.values, values)) return { status: "unchanged", planning: current };
        if (current.revision !== revision) return { status: "stale", planning: current };
        const data = Object.fromEntries(PLANNING_KEYS.map((key) => [key, values[key] ?? null]));
        // The planning_revision trigger advances the counter by one.
        await tx.participantProfile.update({ where: { accountId }, data: { ...data, planningUpdatedAt: now, lastUpdatedById: accountId } });
        await touch(tx, tokenHash, now);
        return { status: "saved", planning: planningOf(await tx.participantProfile.findUnique({ where: { accountId }, select: PLANNING_SELECT })) };
      });
    },
    // Saves the draft's own information from the draft revision the page showed. `values` holds the fields as typed on
    // the page; `copy` names the fields to replace with the profile's values instead, and `release` is "keep" (the
    // draft's current release date), "profile" (copy the profile's date and certainty) or "none" (leave it out). Any
    // copy needs the profile still at `profileRevision`, the version the page showed. `confirm` is the participant's
    // fresh statement, ticked on this page, that they reviewed the information this save leaves in the application.
    // The page never pre-ticks it, so:
    // - an unchanged save without it keeps an earlier confirmation;
    // - a save that changes anything without it clears the earlier confirmation;
    // - a save that copies something new never records it, so copied values are always seen in the application
    //   before they are confirmed.
    // Statuses: "saved" (with `confirmDeferred` and `cleared`), "unchanged", "stale", "profile-changed" (with the
    // current `planning`), "unavailable", "missing" or "session".
    async saveInformation({ tokenHash, accountId, draftId, revision, profileRevision, values, copy, release, confirm, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait). liveSession share-locks the profile, so a copy reads a profile that can't change
        // before this transaction ends.
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        // The write decision, with a reading taken after every lock was granted.
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = shaped(await findAny(tx, { id: draftId }));
        if (current.status !== "DRAFT") return { status: "locked", draft: current };
        const copying = copy.length > 0 || release === "profile";
        let planning = null;
        if (copying) {
          planning = planningOf(await tx.participantProfile.findUnique({ where: { accountId }, select: PLANNING_SELECT }));
          if (planning.revision !== profileRevision) return { status: "profile-changed", draft: current, planning };
        }
        const next = Object.fromEntries(PLANNING_KEYS.map((key) => [key, copy.includes(key) ? planning.values[key] : values[key] ?? null]));
        const nextRelease = release === "profile" ? planning.release : release === "keep" ? current.info.release : { date: null, certainty: null };
        const copiedChange = copy.some((key) => (current.info.values[key] ?? null) !== (next[key] ?? null))
          || (release === "profile" && !sameRelease(current.info.release, nextRelease));
        const changed = !samePlanning(current.info.values, next) || !sameRelease(current.info.release, nextRelease);
        const confirmed = current.info.confirmedRevision !== null;
        const confirmNow = confirm && !copiedChange;
        // Nothing changed: an empty box keeps any earlier confirmation, and a ticked box over an already confirmed
        // version adds nothing. Only a first confirmation of unchanged information is written (from the current page).
        if (!changed && (!confirm || confirmed)) return { status: "unchanged", draft: current, confirmDeferred: false, cleared: false };
        if (current.revision !== revision) return { status: "stale", draft: current };
        if (!await stillVisible(tx, current.programLocationId, catalogNow)) return { status: "unavailable", draft: current };
        const nextRevision = current.revision + 1;
        const data = Object.fromEntries(PLANNING_FIELDS.map((f) => [f.info, next[f.key] ?? null]));
        await tx.participantApplicationDraft.update({
          where: { id: draftId },
          data: {
            ...data, infoReleaseDate: nextRelease.date ?? null, infoReleaseDateCertainty: nextRelease.certainty ?? null,
            infoConfirmedRevision: confirmNow ? nextRevision : null, revision: nextRevision, lastEditedAt: now,
          },
        });
        await touch(tx, tokenHash, now);
        return {
          status: "saved", draft: shaped(await findAny(tx, { id: draftId })),
          confirmDeferred: confirm && !confirmNow, cleared: confirmed && !confirmNow,
        };
      });
    },

    // Starts the correction of a version a DOC reviewer returned: a NEW draft row (correctsDraftId) on the same recipient
    // and form version, holding copies of the returned version's answers and information, so the returned version, its
    // consent, review item and decision stay exactly as they were. The copy starts unconfirmed (the participant confirms
    // the information again) and unapproved, so it needs a fresh review, a fresh approval and a fresh COIII submission;
    // nothing about the earlier consent carries over. The release date is copied only while the profile still records
    // exactly it (the database refuses any other release date in a draft); otherwise it is left out (`releaseDropped`).
    // Correcting continues an application the participant already has, so, like editing a draft, it needs only the listing
    // to be shown and the returned version's form still to be the program's published one (the database starts a draft
    // only on the published version); it doesn't need the application permission or the program's application setting.
    // Approval and submission judge those again, as they do for every application. Locks, in the order approval uses: the
    // start advisory lock (so a start and a correction for one program queue), the session, the returned row, then the
    // program and its published form. Statuses: "created", "exists" (a correction is already open: it is returned),
    // "not-returned", "form-superseded", "unavailable", "session" or "missing".
    async startCorrection({ tokenHash, accountId, draftId, clock }) {
      const target = await (await getClient()).participantApplicationDraft.findFirst({ where: { id: draftId, accountId }, select: { programLocationId: true } });
      if (!target) return { status: "missing" };
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockStart(tx, accountId, target.programLocationId);
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        await lockProgramPlace(tx, target.programLocationId);
        await lockPublishedForm(tx, target.programLocationId);
        // The write decision, with a reading taken after every lock was granted.
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const returned = shaped(await findAny(tx, { id: draftId }));
        if (returned.status !== "RETURNED") return { status: "not-returned", draft: returned };
        if (returned.correction) return { status: "exists", draft: shaped(await findAny(tx, { id: returned.correction.id, accountId })) };
        if (!await stillVisible(tx, returned.programLocationId, catalogNow)) return { status: "unavailable", draft: returned };
        const published = await tx.applicationFormVersion.findFirst({ where: { programLocationId: returned.programLocationId, status: "PUBLISHED" }, select: { id: true } });
        if (published?.id !== returned.formVersionId) return { status: "form-superseded", draft: returned };
        const created = await tx.participantApplicationDraft.create({
          data: { accountId, programLocationId: returned.programLocationId, formVersionId: returned.formVersionId, revision: 1, createdAt: now, lastEditedAt: now, correctsDraftId: returned.id },
          select: { id: true },
        });
        // The information (the database starts a draft's information empty and unconfirmed, so it is copied in a second
        // write at revision 2), then the answers. Nothing is confirmed or approved.
        const profile = await tx.participantProfile.findUnique({ where: { accountId }, select: { releaseDate: true, releaseDateCertainty: true } });
        const keepRelease = returned.info.release.certainty === null
          || (sameRelease(returned.info.release, { date: profile.releaseDate, certainty: profile.releaseDateCertainty }));
        const copy = Object.fromEntries(PLANNING_FIELDS.map((f) => [f.info, returned.info.values[f.key] ?? null]));
        await tx.participantApplicationDraft.update({
          where: { id: created.id },
          data: { ...copy, ...(keepRelease ? { infoReleaseDate: returned.info.release.date ?? null, infoReleaseDateCertainty: returned.info.release.certainty ?? null } : {}), revision: 2, lastEditedAt: now },
        });
        for (const q of returned.questions) {
          const value = returned.saved.get(q.id) ?? null;
          if (value !== null) await tx.participantApplicationAnswer.create({ data: { draftId: created.id, questionId: q.id, ...row(q.id, value) } });
        }
        await touch(tx, tokenHash, now);
        return { status: "created", releaseDropped: !keepRelease, draft: shaped(await findAny(tx, { id: created.id })) };
      });
    },

    // The participant approves the exact saved version shown on the final review page (`revision`). The application
    // becomes APPROVED (locked) at the next revision and one open consent records that revision, its form version, a
    // digest of the recipient, confirmed information, answers and attachments, the approval time and the original
    // 24-hour window. An approval whose window has passed is marked EXPIRED and replaced by this fresh one; the content
    // is unchanged, so the participant approves it again knowingly. Statuses: "approved", "already" (an approval is
    // still usable), "stale" (the page showed another revision), "submitted", "returned", "unavailable" (the listing is not shown),
    // "program" / "permission" (as for a new application), "form-superseded" (the program published a newer form
    // version), "incomplete" (with `reasons`), "session" or "missing". Nothing is written for any of them but "approved".
    async approve({ tokenHash, accountId, draftId, revision, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait), in the order staff submission uses: the application, its approval, then the program,
        // its published form and the participant's capability.
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        const open = await lockOpenConsent(tx, draftId);
        const { programLocationId } = await tx.participantApplicationDraft.findUnique({ where: { id: draftId }, select: { programLocationId: true } });
        await lockProgramPlace(tx, programLocationId);
        await lockPublishedForm(tx, programLocationId);
        await lockCapabilities(tx, accountId);
        // The write decision, with a reading taken after every lock was granted. Session limits, listing freshness and
        // provider representation are all judged at it (again on every retry).
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = shaped(await findAny(tx, { id: draftId }));
        if (current.status === "SUBMITTED") return { status: "submitted", draft: current };
        if (current.status === "RETURNED") return { status: "returned", draft: current };
        if (current.revision !== revision) return { status: "stale", draft: current };
        if (current.status === "APPROVED" && open && consentUsable(open, now)) return { status: "already", draft: current };
        if (!await stillVisible(tx, current.programLocationId, catalogNow)) return { status: "unavailable", draft: current };
        const problem = await startProblem(tx, { accountId, programLocationId: current.programLocationId, now, catalogNow });
        if (problem.status !== "ok") return { ...problem, draft: current };
        if (problem.formVersionId !== current.formVersionId) return { status: "form-superseded", draft: current };
        const reasons = incompleteReasons(current);
        if (reasons.length) return { status: "incomplete", reasons, draft: current };
        if (open) {
          const { count } = await tx.participantApplicationConsent.updateMany({ where: { id: open.id, status: "APPROVED" }, data: { status: "EXPIRED", endedAt: now } });
          if (count !== 1) throw Object.assign(new Error("The open approval changed under its lock."), { code: "P2034" });
        }
        const locked = await tx.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "APPROVED", revision: current.revision + 1 }, select: { revision: true } });
        const consent = await tx.participantApplicationConsent.create({
          data: {
            draftId, accountId, programLocationId: current.programLocationId, formVersionId: current.formVersionId, draftRevision: locked.revision,
            contentDigest: applicationDigest({ programLocationId: current.programLocationId, formVersionId: current.formVersionId, info: current.info, answers: current.saved }),
            approvedAt: now, expiresAt: new Date(+now + CONSENT_WINDOW_MS),
          },
          select: { id: true },
        });
        await tx.applicationEvent.create({ data: { draftId, consentId: consent.id, accountId, actorId: accountId, kind: "APPROVED", occurredAt: now } });
        await touch(tx, tokenHash, now);
        return { status: "approved", draft: shaped(await findAny(tx, { id: draftId })) };
      });
    },

    // Withdraw: the participant takes back an application that was entered into DOC review and has not been delivered.
    // It locks what DOC review's decision and the delivery lock, in their order (see withdrawBeforeDelivery), so a
    // withdrawal and a decision or delivery racing for one application have exactly one winner. Statuses: "withdrawn"
    // (recorded), "already", "delivered" (too late), "decided" (DOC review returned or rejected it), "unsubmitted" (not
    // yet in DOC review: use Make changes), "session" or "missing".
    async answerOffer({ tokenHash, accountId, draftId, clock, offerId, revision, kind, question }) {
      return serializable(async tx => {
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return "session";
        if (!(await lockOwnDraft(tx, accountId, draftId)).length) return "changed";
        const item = await tx.providerInboxItem.findFirst({
          where: { accountId, kind: "APPLICATION", delivery: { applicationReviewItem: { draftId, accountId } } },
          select: { id: true, programLocationId: true },
        });
        if (!item) return "changed";
        await tx.$queryRaw`SELECT id FROM provider_inbox_items WHERE id=${item.id}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM provider_replies WHERE inbox_item_id=${item.id}::uuid FOR SHARE`;
        const now = clock.now();
        if (!await liveSession(tx, { tokenHash, accountId, now })) return "session";
        if (await tx.deliveryWithdrawal.count({ where: { inboxItemId: item.id } })) return "changed";
        const active = await currentOffer(tx, item.id);
        if (active?.category !== "Offer" || active.id !== offerId) return "changed";
        const previous = await tx.offerResponse.findMany({ where: { offerId }, select: { kind: true, outcome: true } });
        if (String(previous.length) !== revision || previous.some(r => r.kind === "Decline" ||
          (r.kind === "Proceed" && r.outcome === "Approved") || !r.outcome)) return "changed";
        if (kind === "Proceed" && active.deadline && active.deadline <= now) return "overdue";
        if (kind !== "Decline" && !(await providerInteractions(tx, item.programLocationId, now))?.available) return "paused";
        await tx.offerResponse.create({ data: { offerId, kind, question: kind === "Question" ? question : null, respondedAt: now, dueAt: reviewDueAt(now) } });
        await touch(tx, tokenHash, now);
        return "saved";
      });
    },

    async withdraw({ inboxId, tokenHash, accountId, draftId, clock }) {
      return serializable(async (tx) => {
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        const current = await tx.participantApplicationDraft.findUnique({ where: { id: draftId }, select: { status: true } });
        if (current.status !== "SUBMITTED" && current.status !== "RETURNED") return { status: "unsubmitted" };
        // The review item and delivery locks are taken inside; the reading and the session check come after them.
        let now = null;
        const readNow = async () => {
          const reading = readClock(clock).now;
          if (!await liveSession(tx, { tokenHash, accountId, now: reading })) return null;
          now = reading;
          return reading;
        };
        const outcome = await withdrawBeforeDelivery(tx, { kind: "APPLICATION", draftId, accountId, readNow, inboxId });
        if (["requested", "withdrawn"].includes(outcome.status)) await touch(tx, tokenHash, now);
        return { ...outcome, draft: shaped(await findAny(tx, { id: draftId })) };
      });
    },

    // Make changes: revokes an unused approval and returns the application to an editable draft with the same content,
    // at the next revision. It acts only on the exact approval the participant's page showed (`consentId`), compared
    // under the locks: a page left open on an earlier approval can never revoke a newer one. An approval whose window
    // had already passed is recorded as EXPIRED rather than revoked. An application already entered into review is never
    // changed here. Statuses: "reopened" (with `revoked`), "stale" (the open approval is not the one the page showed),
    // "editable" (it was already a draft), "submitted", "returned", "session" or "missing".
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
        const current = shaped(await findAny(tx, { id: draftId }));
        if (current.status === "SUBMITTED") return { status: "submitted", draft: current };
        if (current.status === "RETURNED") return { status: "returned", draft: current };
        if (current.status === "DRAFT") return { status: "editable", draft: current };
        if (!open || open.id !== consentId) return { status: "stale", draft: current };
        const revoked = consentUsable(open, now);
        const { count } = await tx.participantApplicationConsent.updateMany({
          where: { id: open.id, status: "APPROVED" }, data: { status: revoked ? "REVOKED" : "EXPIRED", endedAt: now },
        });
        if (count !== 1) throw Object.assign(new Error("The open approval changed under its lock."), { code: "P2034" });
        await tx.participantApplicationDraft.update({ where: { id: draftId }, data: { status: "DRAFT", revision: current.revision + 1 } });
        await tx.applicationEvent.create({ data: { draftId, consentId: open.id, accountId, actorId: accountId, kind: "CHANGES_MADE", occurredAt: now } });
        await touch(tx, tokenHash, now);
        return { status: "reopened", revoked, draft: shaped(await findAny(tx, { id: draftId })) };
      });
    },
  };
}
