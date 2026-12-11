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
import { liveSession } from "../auth/database-store.js";
import { loadSubmissionPermissions } from "../capabilities/effective.js";
import { publishedListingWhere } from "../catalog/database-catalog.js";
import { providerInteractions } from "../provider/representation.js";
import { answerMap, sameAnswers } from "./application-answers.js";
import { PLANNING_FIELDS, PLANNING_KEYS, samePlanning, sameRelease } from "./planning-fields.js";

const QUESTION_SELECT = {
  id: true, position: true, questionType: true, prompt: true, helpText: true, required: true, choices: true, numberMin: true, numberMax: true, numberUnit: true,
};
const VERSION_SELECT = { id: true, versionNumber: true, status: true, publishedAt: true, supersededAt: true };
const INFO_SELECT = Object.fromEntries([...PLANNING_FIELDS.map((f) => [f.info, true]), ["infoReleaseDate", true], ["infoReleaseDateCertainty", true], ["infoConfirmedRevision", true]]);
const draftFields = { id: true, programLocationId: true, formVersionId: true, status: true, revision: true, createdAt: true, lastEditedAt: true, ...INFO_SELECT };
// A draft with its exact form version, that version's questions in order, and its saved answers.
const draftDetail = {
  ...draftFields,
  formVersion: { select: { ...VERSION_SELECT, questions: { orderBy: { position: "asc" }, select: QUESTION_SELECT } } },
  answers: { select: { questionId: true, answerText: true, answerNumber: true } },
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
  const { formVersion, answers, ...draft } = row;
  const { questions, ...version } = formVersion;
  return { ...draft, version, questions, saved: answerMap(answers), info: infoOf(draft) };
};
// The participant's reusable planning information, as the planning page and the copy read it.
const PLANNING_SELECT = { ...Object.fromEntries(PLANNING_KEYS.map((key) => [key, true])), releaseDate: true, releaseDateCertainty: true, planningRevision: true, planningUpdatedAt: true };
const planningOf = (row) => row && {
  values: Object.fromEntries(PLANNING_KEYS.map((key) => [key, row[key] ?? null])),
  release: { date: row.releaseDate ?? null, certainty: row.releaseDateCertainty },
  revision: row.planningRevision, updatedAt: row.planningUpdatedAt ?? null,
};
// Every application the participant still has. Only DRAFT exists so far.
const ACTIVE = "DRAFT";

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
const lockOwnDraft = (tx, accountId, draftId) => tx.$queryRaw`
  SELECT id FROM participant_application_drafts
  WHERE id = ${draftId}::uuid AND account_id = ${accountId}::uuid AND status = 'DRAFT'
  FOR UPDATE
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
  const findActive = (client, where) => client.participantApplicationDraft.findFirst({ where: { ...where, status: ACTIVE }, select: draftDetail });

  return {
    // The participant's applications, most recently edited first, each with its form version's questions and answers.
    async listDrafts(accountId) {
      const db = await getClient();
      return (await db.participantApplicationDraft.findMany({
        where: { accountId, status: ACTIVE }, orderBy: [{ lastEditedAt: "desc" }, { id: "desc" }], select: draftDetail,
      })).map(shaped);
    },
    // One of this participant's applications, or null (also for another participant's).
    async getDraft(accountId, draftId) {
      return shaped(await findActive(await getClient(), { id: draftId, accountId }));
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
          return { status: "created", draft: shaped(await findActive(tx, { id: created.id })) };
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
    // erase drafts). Statuses: "saved", "unchanged", "stale", "unavailable", "missing" or "session".
    async saveDraft({ tokenHash, accountId, draftId, revision, answers, clock }) {
      return serializable(async (tx) => {
        // Locks (these may wait).
        await lockSession(tx, tokenHash);
        if (!await liveSession(tx, { tokenHash, accountId, now: clock.now() })) return { status: "session" };
        if ((await lockOwnDraft(tx, accountId, draftId)).length !== 1) return { status: "missing" };
        // The write decision, with a reading taken after every lock was granted.
        const { now, catalogNow } = readClock(clock);
        if (!await liveSession(tx, { tokenHash, accountId, now })) return { status: "session" };
        const current = shaped(await findActive(tx, { id: draftId }));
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
        return { status: "saved", draft: shaped(await findActive(tx, { id: draftId })) };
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
        const current = shaped(await findActive(tx, { id: draftId }));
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
          status: "saved", draft: shaped(await findActive(tx, { id: draftId })),
          confirmDeferred: confirm && !confirmNow, cleared: confirmed && !confirmNow,
        };
      });
    },
  };
}
