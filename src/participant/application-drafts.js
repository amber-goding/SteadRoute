// Participant application drafts: start, save and resume (PRD sections 11, 12 and 23; wireframes 04 to 07).
//
// From an eligible participating program's profile, a signed-in participant reviews the program's published application
// form and starts a private draft on that exact form version. They answer its questions (short text, single choice,
// yes/no/unsure and number), save at any point with answers still blank, and come back to it from My workspace. The page
// lists the required questions still blank; an answer that doesn't fit its question is refused with the typed answers
// kept. Saving sends nothing: it creates no consent, submission, review case, queue task, delivery or notification, and
// no staff or provider page reads a draft. Staff assistance, documents, consent, submission and delivery come in later
// slices.
//
// Your information (PRD sections 7 and 11; wireframes 06 and 07): the participant keeps reusable planning information on
// their planning page, and each draft has its own copy. The Your information step shows both side by side; the
// participant explicitly chooses which profile values to copy, can edit the application's values without touching the
// profile, and confirms they reviewed the information. The release date and its certainty come only from the profile
// (recorded by staff) and are copied together or left out. Official identity is not part of it. A later profile change
// never changes a draft.
//
// Review application (wireframes 09 and 10): the private final review showing the recipient program and location, the
// pinned form version, the saved information and saved answers, and what is still missing, with links back to edit.
// When nothing blocks it, the participant explicitly approves that exact saved version. Approval locks it (answers and
// information become read only, in the pages and in the database), shows the original 24-hour window in which an
// authorized COIII at the participant's current facility may enter it into DOC review (src/staff/application-submissions.js),
// and offers Make changes, which revokes an unused approval before anything can be edited. Approval sends nothing: staff
// submission, DOC review and delivery are separate steps. An approval whose window passed before staff submitted it is
// kept as an expired, locked application: approve it again or make changes. Once staff enter it into review it is
// "Awaiting DOC review" and never changes here.
//
// Starting a NEW draft needs, at the action: a live participant session; a program whose listing is shown (published,
// current, Arizona), provider managed and participating, with its application setting on, an active verified
// representative and a published form (exactly the version the start page showed); and the participant's effective
// application permission (facility setting AND their own permission at their current facility). One active application
// per participant and program-location: starting again opens the existing draft.
//
// An existing draft follows PRD section 12 ("capability changes do not erase drafts"): after a permission change, a
// transfer, or the program pausing or closing applications, it stays listed and can still be opened and edited. Editing
// needs only the listing to be shown, because the page names the exact program and location; while it isn't, the draft
// can be read but not changed, and opens normally again if the listing returns. A draft stays on its own form version:
// a newer publication never replaces its questions or remaps its answers (guided migration is a later slice).
//
// Every request starts from the participant session cookie; the participant is never taken from the request. Each form
// carries a token bound to the session, the action and the exact program or draft, and a save also carries the draft
// revision it was made from, so a save from an older page writes nothing. Answers travel only in POST bodies and are
// never put in a URL or a log line.
import { actionToken } from "../auth/browser-tokens.js";
import { sameSecret, tokenDigest } from "../auth/secrets.js";
import { WARNING_MS } from "../auth/participant-auth.js";
import { findVisibleProfile, isProgramLocationId } from "../catalog/profile.js";
import { isSearchable } from "../catalog/search.js";
import { stackFrames } from "../log-safety.js";
import { dateTime } from "../catalog/format.js";
import { FIXED_ANSWERS, QUESTION_TYPES, answerDescription } from "../provider/application-forms.js";
import { consentUsable, unsupportedRequirements } from "../applications/consent.js";
import { ANSWER_LIMITS, answerAnchor, answerField, answerText, formValues, missingRequired, progressSummary, readAnswers } from "./application-answers.js";
import { PAYMENT_CHOICES, PLANNING_FIELDS, PLANNING_KEYS, RELEASE_ID, planningFormValues, planningText, readPlanning, releaseText, sameRelease } from "./planning-fields.js";

const isId = isProgramLocationId; // every ID here is a UUID

export const DRAFT_LABEL = "Draft · Not sent";

// The stage of a participant's application, at `now`: "draft" (editable), "approved" (locked, approval still usable),
// "expired" (locked, approval window passed before staff submitted it), "submitted" (awaiting DOC review), or, once a DOC
// reviewer decided it, "review-approved" (approved for delivery: its delivery status is review.delivery: pending, on hold,
// delivered or acknowledged), "withdrawn" (the participant took it back before delivery), "returned" (returned for correction; the
// participant corrects a new draft) or "rejected".
export function applicationStage(draft, now) {
  if (draft.status === "RETURNED") return "returned";
  if (draft.status === "SUBMITTED") {
    if (draft.review?.withdrawal) return "withdrawn";
    const decided = draft.review?.status;
    if (decided === "APPROVED_FOR_DELIVERY") return "review-approved";
    if (decided === "RETURNED_FOR_CORRECTION") return "returned";
    if (decided === "REJECTED") return "rejected";
    return "submitted";
  }
  if (draft.status === "APPROVED") return draft.consent && consentUsable(draft.consent, now) ? "approved" : "expired";
  return "draft";
}
// Status wording shared by the workspace, the program profile and the review page.
export const STAGE_LABELS = Object.freeze({
  draft: DRAFT_LABEL,
  approved: "Approved — awaiting staff submission",
  expired: "Approval expired · Not sent",
  submitted: "Awaiting DOC review",
  "review-approved": "Approved in DOC review",
  withdrawn: "Withdrawn by you · Not delivered",
  returned: "Returned for correction",
  rejected: "Not approved in DOC review",
});

const PROGRAM_REASONS = Object.freeze({
  unavailable: "This program isn't available right now.",
  research: "This is a research listing. The program doesn't take applications through SteadRoute.",
  paused: "This program has paused new applications in SteadRoute.",
  closed: "This program doesn't take applications through SteadRoute right now.",
  "no-representative": "No one at this program can receive applications through SteadRoute right now.",
  "no-form": "This program hasn't published an application form in SteadRoute yet.",
});

const FORM_SUPERSEDED = (version) => `The program published a newer version of its application form. This application stays on version ${version}, and moving it to the newer version isn't available in SteadRoute yet, so it can't be approved.`;

// Plain wording for why a new application can't be started. An inactive account, facility or agency never reaches this
// point (the session check refuses it first).
export function applicationStartReason(problem) {
  if (!problem || problem.status === "ok") return null;
  if (problem.status === "program") return PROGRAM_REASONS[problem.reason] ?? PROGRAM_REASONS.unavailable;
  if (problem.blockers.includes("facility-setting-off")) return "Your facility isn't allowing new applications right now.";
  if (problem.blockers.some((b) => b === "participant-off" || b === "no-participant-record")) return "Your COIII needs to turn on applications for you before you can start one.";
  return "New applications aren't available for your account right now.";
}

const SAVED = "Application draft saved. Only you can see it. It has not been sent.";
const STARTED = "Application draft started. Only you can see it. Nothing has been sent.";
const ENDED = "Your session ended, so nothing was saved. Your last saved draft is kept. Sign in again to continue.";
// What the signed-out page says when the session ends between the start of a request and its page (see `view`).
const OPENED_ENDED = "Your session ended. Sign in again to continue.";
const ALREADY_ENDED = "Your session ended. Your application draft is saved, and only you can see it. Sign in again to continue.";
const SAVED_ENDED = "Your application draft was saved, then your session ended. Only you can see it, and it has not been sent. Sign in again to continue.";
const STARTED_ENDED = "Your application draft was started, then your session ended. Only you can see it. Sign in again to continue.";
const PLANNING_SAVED = "Your planning information is saved. Applications you already started keep their own information. To use a change in one, copy it from that application's Your information step.";
const PLANNING_ENDED = "Your session ended, so your planning information was not saved. Sign in again to continue.";
const PLANNING_SAVED_ENDED = "Your planning information was saved, then your session ended. Sign in again to continue.";
const APPROVE_ENDED = "Your session ended, so your application was not approved. Your saved application is kept. Sign in again to continue.";
const APPROVED_ENDED = "Your application was approved, then your session ended. Nothing has been sent. Sign in again to see it.";
const CHANGES_ENDED = "Your session ended, so your approval was not changed. Sign in again to continue.";
const REOPENED_ENDED = "Your approval was withdrawn and your application is a draft again, then your session ended. Nothing was sent. Sign in again to edit it.";
const UNCHANGED_ENDED = "Your session ended. Nothing was changed. Sign in again to continue.";
const WITHDRAW_ENDED = "Your session ended, so nothing was withdrawn. Sign in again to check your application.";
const CORRECT_ENDED = "Your session ended, so no correction was started. Sign in again to continue.";
const CORRECTED_ENDED = "Your correction was started, then your session ended. Nothing was sent. Sign in again to open it from your workspace.";
const UNCONFIRMED_ENDED = "Your session ended, and we couldn't confirm your last change. Sign in again, then open your application from your workspace to check it.";

const programOf = (profile) => {
  const l = profile.listing;
  return { programLocationId: l.programLocationId, programName: l.programName, organizationName: l.organizationName, city: l.city, state: l.state, isFictional: l.isFictional };
};

// The questions as the participant sees them: type, what the answer looks like, and the field names.
const presented = (questions) => questions.map((q, index) => ({
  ...q, number: index + 1, typeLabel: QUESTION_TYPES[q.questionType], answerHint: answerDescription(q), field: answerField(q), anchor: answerAnchor(q),
}));

// A saved draft's answers in order, as the participant reads them back.
const savedList = (draft) => presented(draft.questions).map((q) => ({ number: q.number, prompt: q.prompt, required: q.required, anchor: q.anchor, answer: answerText(q, draft.saved.get(q.id)) }));

export const draftPath = (id) => `/participant/applications/${id}`;
export const informationPath = (id) => `/participant/applications/${id}/information`;
export const reviewPath = (id) => `/participant/applications/${id}/review`;
export const changesPath = (id) => `/participant/applications/${id}/changes`;
export const correctPath = (id) => `/participant/applications/${id}/correct`;
export const withdrawPath = (id) => `/participant/applications/${id}/withdraw`;
import { latestOffer } from "../delivery/offers.js";
const offerAction = (draftId, offerId, revision) => `application:offer:${draftId}:${offerId}:${revision}`;
const withdrawAction = (draftId) => `application:withdraw:${draftId}`;
// The Make changes form's action name: the application and the exact approval the page showed.
const changesAction = (draftId, consentId) => `application:changes:${draftId}:${consentId}`;
export const PLANNING_PATH = "/participant/planning";

// Saved information (a draft's own, or the profile's) as the participant reads it back, in page order. `text` null: not
// filled in (or, for the release date, not included).
const infoList = (info) => [
  ...PLANNING_FIELDS.map((f) => ({ key: f.key, label: f.label, text: planningText(f, info.values[f.key]) })),
  { key: "release", label: "Release date", text: releaseText(info.release.date, info.release.certainty) },
];
const isReviewed = (draft) => draft.info.confirmedRevision !== null;
const RELEASE_CHOICES = Object.freeze(["keep", "profile", "none"]);
const defaultRelease = (draft) => (draft.info.release.certainty ? "keep" : "none");

const text = (value) => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : null;
};
const readRevision = (value) => {
  const v = text(value);
  return v !== null && /^[1-9]\d{0,8}$/.test(v) ? Number(v) : null;
};
const readCount = (value) => {
  const v = text(value);
  return v !== null && /^(0|[1-9]\d{0,8})$/.test(v) ? Number(v) : null;
};
const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]).filter((v) => typeof v === "string");

export function createApplicationDrafts({ store, auth, catalog, cookies, logger = null }) {
  // The clocks a write reads at its decision (after its locks, and again on every retry), not when the request arrived.
  const clock = Object.freeze({ now: () => auth.now(), catalogNow: () => catalog.now() });

  async function current(req) {
    const token = cookies.sessionToken(req);
    const session = token ? await auth.readSession(token) : null;
    if (session) return { token, ...session };
    return token ? { ended: true } : null;
  }

  const signedOut = (who, message, change = false) => ({
    kind: "signed-out",
    status: who?.ended || change ? 401 : 200,
    message: who?.ended ? message ?? OPENED_ENDED : change ? "Sign in to save an application." : "Sign in to use your applications.",
  });
  const sessionEnded = (message = ENDED) => ({ kind: "signed-out", status: 401, message });
  const notFound = () => ({ kind: "not-found" });
  const toDraft = (draftId) => ({ kind: "redirect", location: `/participant/applications/${draftId}` });
  const toReview = (draftId) => ({ kind: "redirect", location: reviewPath(draftId) });

  // The final session check before any application page is rendered, read again after any write (so the clock shown
  // includes a save). A session that ended since the request began gets the signed-out response, never a page built
  // from the earlier session: no answers, no typed text and no session clock. `ended` is that response's wording.
  async function view(who, status, viewName, locals, ended) {
    if (typeof ended !== "string") throw new TypeError("Every application page names its signed-out wording.");
    const fresh = await auth.readSession(who.token);
    if (!fresh) return { kind: "signed-out", status: 401, message: ended };
    return {
      kind: "render", status, view: viewName,
      locals: {
        expiresIn: fresh.expiresIn, warningMs: WARNING_MS, absoluteFirst: fresh.absoluteFirst,
        warningMessage: locals.readOnly
          ? "Your session is about to end. You'll need to sign in again after it ends. Your saved application is kept."
          : fresh.absoluteFirst
            ? `Your session is about to end. Save ${locals.saveWhat ?? "your draft"} now. You'll need to sign in again after it ends.`
            : `Your session is about to end. Save ${locals.saveWhat ?? "your draft"} to keep your changes and stay signed in.`,
        facility: fresh.facility, scripts: ["/assets/js/participant-session.js"],
        draftLabel: DRAFT_LABEL, fixedAnswers: FIXED_ANSWERS, textLimit: ANSWER_LIMITS.text,
        notice: null, errors: [], conflict: null, formRevision: null, newerVersion: null, reason: null,
        stage: "draft", stageLabels: STAGE_LABELS, consent: null, review: null, decision: null, delivery: null, withdrawUrl: null, withdrawCsrf: null, history: [], correctCsrf: null, correctUrl: null, correctionUrl: null, earlierReturn: null,
        ...locals,
      },
    };
  }

  function failed(error, what) {
    logger?.error(`Application draft ${what} failed`, { errorName: error?.name, errorCode: error?.code, frames: stackFrames(error) });
    return { kind: "workspace", status: 503, endedMessage: UNCONFIRMED_ENDED, notice: { kind: "error", message: "We couldn't confirm that change, so your application may not have changed. Open it from your workspace to check, then try again." } };
  }

  const visible = (programLocationId) => findVisibleProfile(catalog, programLocationId, { now: catalog.now() });

  // The draft page (wireframes 06 and 07): the form with the saved answers (or `values` typed on this page), what is
  // still needed, and who can see it. Without a shown listing it is read-only and names no program.
  // The version number of a newer publication when the draft's own version has been superseded, or null.
  async function newerVersionOf(draft) {
    if (draft.version.status === "PUBLISHED") return null;
    const published = await store.publishedForm(draft.programLocationId);
    return published && published.versionNumber > draft.version.versionNumber ? published.versionNumber : null;
  }

  async function draftPage(who, draft, profile, status, extra, ended) {
    const questions = presented(draft.questions);
    const missing = missingRequired(draft.questions, draft.saved);
    const newerVersion = await newerVersionOf(draft);
    const history = draft.correctsDraftId ? await store.earlierVersions(who.accountId, draft.id) : [];
    return view(who, status, "participant/application", {
      history, earlierReturn: history.at(-1)?.decision ?? null,
      pageTitle: profile ? `Application to ${profile.listing.programName}` : "Application draft",
      mode: profile ? "edit" : "unavailable", program: profile ? programOf(profile) : null, draft, questions,
      values: formValues(draft.questions, draft.saved), saved: savedList(draft), missing: missing.map((m) => ({ ...m, anchor: answerAnchor(m.question) })),
      progress: progressSummary(draft.questions, draft.saved), newerVersion,
      information: { reviewed: isReviewed(draft), filled: infoList(draft.info).filter((item) => item.text !== null).length, url: informationPath(draft.id) },
      reviewUrl: reviewPath(draft.id),
      csrf: profile ? actionToken(`application:save:${draft.id}`, who.token) : null,
      ...extra,
    }, ended);
  }

  // The Your information step (wireframe 07's first section): the application's own values in a form, the profile's
  // value beside each one with a choice to copy it, the staff-recorded release date (keep, copy or leave out), and the
  // confirmation. `values`, `copied` and `releaseChoice` are what the form shows (saved, or as sent). The confirmation
  // box is never pre-ticked, not even to show a page again after a refused save: an earlier confirmation is shown as
  // status, and every confirmation is a fresh choice on the page that is submitted.
  // Without a shown listing it is read only and names no program.
  async function informationPage(who, draft, profile, status, extra, ended) {
    const planning = await store.readPlanning(who.accountId);
    const fields = PLANNING_FIELDS.map((f) => {
      const mine = planning.values[f.key] ?? null;
      const here = draft.info.values[f.key] ?? null;
      return { ...f, profileText: planningText(f, mine), same: mine === here, canCopy: mine !== null && mine !== here };
    });
    const release = {
      application: releaseText(draft.info.release.date, draft.info.release.certainty),
      profile: releaseText(planning.release.date, planning.release.certainty),
      same: sameRelease(draft.info.release, planning.release),
    };
    return view(who, status, "participant/application-information", {
      pageTitle: profile ? `Your information: application to ${profile.listing.programName}` : "Your information",
      mode: profile ? "edit" : "unavailable", program: profile ? programOf(profile) : null, draft, fields, release, releaseId: RELEASE_ID,
      paymentChoices: PAYMENT_CHOICES, saved: infoList(draft.info), reviewed: isReviewed(draft), profileRevision: planning.revision,
      values: planningFormValues(draft.info.values), copied: [], releaseChoice: defaultRelease(draft),
      draftUrl: draftPath(draft.id), reviewUrl: reviewPath(draft.id), planningUrl: PLANNING_PATH,
      csrf: profile ? actionToken(`application:information:${draft.id}`, who.token) : null,
      ...extra,
    }, ended);
  }

  // The review page (wireframes 09 and 10), for every stage: the recipient, pinned form version, saved information and saved
  // answers, each linked back to where it is edited while the application is a draft. A draft (or an expired approval)
  // also shows what is still missing and, when nothing blocks it, the approval form. An approved application shows its
  // original window and Make changes; one awaiting DOC review shows when it entered review. `extra` carries a notice or
  // errors; the page always shows the application as it is saved now.
  async function reviewPage(who, draft, profile, status = 200, extra = {}, ended = OPENED_ENDED) {
    const now = auth.now();
    const stage = applicationStage(draft, now);
    const editable = stage === "draft";
    const open = stage === "draft" || stage === "expired";
    const missing = open ? missingRequired(draft.questions, draft.saved).map((m) => ({ text: `Question ${m.number}: ${m.question.prompt}`, url: `${draftPath(draft.id)}#${answerAnchor(m.question)}` })) : [];
    if (open && !isReviewed(draft)) missing.unshift({ text: "Your information: confirm you reviewed it for this application", url: `${informationPath(draft.id)}#information-confirm` });
    if (open && unsupportedRequirements(draft.questions).length) missing.push({ text: "This application form asks for something SteadRoute can't collect yet, such as a document, so it can't be approved or sent.", url: null });
    // What else blocks approval now: the program, the participant's permission and the form's version. Judged again,
    // under locks, when the participant approves.
    const blockers = [];
    const newerVersion = await newerVersionOf(draft);
    if (open) {
      if (!profile) blockers.push("This program isn't available right now, so this application can't be approved.");
      else {
        const check = await store.startCheck({ accountId: who.accountId, programLocationId: draft.programLocationId, now, catalogNow: catalog.now() });
        const reason = applicationStartReason(check);
        if (reason) blockers.push(`${reason} Your application is kept, and you can still edit it.`);
        else if (check.formVersionId !== draft.formVersionId) blockers.push(FORM_SUPERSEDED(draft.version.versionNumber));
      }
    }
    const canApprove = open && profile && blockers.length === 0 && missing.length === 0;
    const history = draft.correctsDraftId || stage === "returned" ? await store.earlierVersions(who.accountId, draft.id) : [];
    const needsCorrection = stage === "returned" && !draft.correction;
    return view(who, status, "participant/application-review", {
      history, decision: draft.review?.decision ?? null, earlierReturn: history.at(-1)?.decision ?? null,
      correctUrl: needsCorrection ? correctPath(draft.id) : null, correctionUrl: stage === "returned" && draft.correction ? draftPath(draft.correction.id) : null,
      correctCsrf: needsCorrection ? actionToken(`application:correct:${draft.id}`, who.token) : null,
      pageTitle: profile ? `${editable ? "Review your application to" : "Your application to"} ${profile.listing.programName}` : "Your application",
      mode: profile ? "edit" : "unavailable", program: profile ? programOf(profile) : null, draft, newerVersion,
      information: infoList(draft.info), reviewed: isReviewed(draft), answers: savedList(draft), missing, blockers, canApprove,
      progress: progressSummary(draft.questions, draft.saved), stage, consent: draft.consent ?? null, review: draft.review ?? null,
      csrf: canApprove ? actionToken(`application:approve:${draft.id}`, who.token) : null,
      changesCsrf: draft.consent && (stage === "approved" || stage === "expired") ? actionToken(changesAction(draft.id, draft.consent.id), who.token) : null,
      draftUrl: draftPath(draft.id), informationUrl: informationPath(draft.id), changesUrl: changesPath(draft.id), readOnly: true,
      // Delivery status after DOC approval, and the one control that takes the application back while it isn't delivered.
      offer: draft.review?.delivery?.request ? null : latestOffer(draft.review?.delivery?.replies ?? []),
      offerNow: now,
      offerToken: (offer) => actionToken(offerAction(draft.id, offer.id, offer.responses.length), who.token),
      delivery: draft.review?.delivery ?? null,
      withdrawUrl: canWithdraw(draft, stage) ? withdrawPath(draft.id) : null,
      withdrawCsrf: canWithdraw(draft, stage) ? actionToken(withdrawAction(draft.id) + (draft.review?.delivery?.inboxId ? ":" + draft.review.delivery.inboxId : ""), who.token) : null,
      ...extra,
    }, ended);
  }

  // Withdrawal is offered while the application is in review or approved. Delivered items require a separate confirmation.
  const canWithdraw = (draft, stage) => stage === "submitted" || (stage === "review-approved" && !!draft.review?.delivery?.canWithdraw);

  // The participant's own planning page (PRD section 7 "Reusable profile editing"): the six fields they keep, the
  // staff-recorded release date (read only) and where official identity is corrected.
  async function planningPage(who, planning, status, extra, ended) {
    return view(who, status, "participant/planning", {
      pageTitle: "Your planning information", saveWhat: "your planning information", fields: PLANNING_FIELDS, paymentChoices: PAYMENT_CHOICES, planning,
      values: planningFormValues(planning.values), saved: infoList(planning), release: releaseText(planning.release.date, planning.release.certainty),
      csrf: actionToken("planning:save", who.token), drafts: (await store.listDrafts(who.accountId)).length,
      ...extra,
    }, ended);
  }

  // The start page: the published form's questions to review before starting (or why a new draft can't be started).
  async function startPage(who, profile, status, { reason = null, ...extra } = {}, ended = OPENED_ENDED) {
    const programLocationId = profile.listing.programLocationId;
    const form = reason ? null : await store.publishedForm(programLocationId);
    return view(who, status, "participant/application-start", {
      pageTitle: `Start an application to ${profile.listing.programName}`, program: programOf(profile),
      mode: reason || !form ? "blocked" : "start", reason: reason ?? (form ? null : PROGRAM_REASONS["no-form"]),
      form: form && { id: form.id, number: form.versionNumber, questions: presented(form.questions) },
      csrf: actionToken(`application:start:${programLocationId}`, who.token),
      ...extra,
    }, ended);
  }

  const reread = async (who, draftId, fallback) => (await store.getDraft(who.accountId, draftId)) ?? fallback;

  // A save of answers or information for an application that is approved or already in DOC review: nothing is written.
  // The review page shows what is saved now, with the reason and the way forward.
  async function lockedRefusal(who, draft, what) {
    const fresh = await reread(who, draft.id, draft);
    const approved = fresh.status === "APPROVED";
    const message = approved
      ? `This application is approved and locked, so your ${what} were not saved. Choose Make changes first if you want to edit it.`
      : fresh.status === "RETURNED" || fresh.review?.status === "RETURNED_FOR_CORRECTION"
        ? `This version was returned for correction and is kept as it was, so your ${what} were not saved. Start a correction to edit a new copy.`
        : `This application was already entered into DOC review, so your ${what} were not saved. It can't be changed here.`;
    return reviewPage(who, fresh, await visible(fresh.programLocationId), 409, { notice: { kind: "error", message } }, UNCHANGED_ENDED);
  }

  return {
    enabled: true,

    // The applications part of a program profile. `program` is the program's effective availability now (null when it
    // can take applications, otherwise the reason), which the profile's wording follows. Signed out: nothing more.
    // Signed in: the participant's draft for this program (whatever the program's or the participant's permissions are
    // now), or whether a new one can be started and why not.
    async forProfile(req, profile) {
      const programLocationId = profile.listing.programLocationId;
      const times = { now: auth.now(), catalogNow: catalog.now() };
      const who = await current(req);
      const draft = who && !who.ended ? await store.openDraftFor(who.accountId, programLocationId) : null;
      if (!who || who.ended || draft) {
        const program = await store.programCheck({ programLocationId, ...times });
        return draft
          ? {
            signedIn: true, program, draft, progress: progressSummary(draft.questions, draft.saved), stage: applicationStage(draft, times.now),
            draftUrl: draft.status === "DRAFT" ? draftPath(draft.id) : reviewPath(draft.id),
          }
          : { signedIn: false, program };
      }
      const check = await store.startCheck({ accountId: who.accountId, programLocationId, ...times });
      const reason = applicationStartReason(check);
      return {
        signedIn: true, program: check.status === "program" ? check.reason : null, draft: null,
        canStart: !reason, reason, newUrl: `/participant/applications/new/${programLocationId}`,
      };
    },

    // My workspace: the participant's applications, most recently edited first. One whose listing is not shown now is
    // a minimal entry with no program details.
    async workspace(session) {
      const drafts = await store.listDrafts(session.accountId);
      if (drafts.length === 0) return [];
      const now = catalog.now();
      const listings = await catalog.listPublished({ now });
      const shown = new Map(listings.filter((listing) => isSearchable(listing, now)).map((listing) => [listing.programLocationId, listing]));
      const at = auth.now();
      return drafts.map((draft) => {
        const listing = shown.get(draft.programLocationId);
        return {
          id: draft.id, lastEditedAt: draft.lastEditedAt, available: !!listing, listing: listing ?? null,
          versionNumber: draft.version.versionNumber, progress: progressSummary(draft.questions, draft.saved), informationReviewed: isReviewed(draft),
          stage: applicationStage(draft, at), consent: draft.consent ?? null, review: draft.review ?? null, decision: draft.review?.decision ?? null,
          url: draft.status === "DRAFT" ? draftPath(draft.id) : reviewPath(draft.id),
        };
      });
    },

    async newForm(req, programLocationId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isId(programLocationId)) return notFound();
      const profile = await visible(programLocationId);
      if (!profile) return { kind: "program-unavailable" };
      const draft = await store.openDraftFor(who.accountId, programLocationId);
      if (draft) return draft.status === "DRAFT" ? toDraft(draft.id) : toReview(draft.id);
      const reason = applicationStartReason(await store.startCheck({ accountId: who.accountId, programLocationId, now: auth.now(), catalogNow: catalog.now() }));
      return startPage(who, profile, reason ? 403 : 200, { reason });
    },

    async create(req, programLocationId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, ENDED, true);
      if (!isId(programLocationId)) return notFound();
      try {
        const profile = await visible(programLocationId);
        if (!profile) return { kind: "program-unavailable" };
        if (!sameSecret(text(body?.csrf), actionToken(`application:start:${programLocationId}`, who.token))) {
          return startPage(who, profile, 403, { notice: { kind: "error", message: "This form could not be verified, so nothing was started. Check the questions below and choose Start application again." } }, ENDED);
        }
        const formVersionId = text(body?.form);
        if (!formVersionId || !isId(formVersionId)) {
          return startPage(who, profile, 400, { notice: { kind: "error", message: "This page was out of date, so nothing was started. Check the questions below and choose Start application again." } }, ENDED);
        }
        const outcome = await store.startDraft({ tokenHash: tokenDigest(who.token), accountId: who.accountId, programLocationId, formVersionId: formVersionId.toLowerCase(), clock });
        if (outcome.status === "session") return sessionEnded();
        if (outcome.status === "program" || outcome.status === "permission") {
          return startPage(who, profile, 403, { reason: applicationStartReason(outcome), notice: { kind: "error", message: "Nothing was started." } }, ENDED);
        }
        if (outcome.status === "form-changed") {
          return startPage(who, profile, 409, { notice: { kind: "error", message: "The program published a new version of its application form after this page opened, so nothing was started. Check the current questions below, then choose Start application again." } }, ENDED);
        }
        if (outcome.status === "exists" && outcome.draft.status !== "DRAFT") return toReview(outcome.draft.id);
        if (outcome.status === "exists") {
          return draftPage(who, outcome.draft, profile, 200, { notice: { kind: "info", message: "You already have an application draft for this program, so nothing new was started. Your draft is shown below." } }, ALREADY_ENDED);
        }
        return draftPage(who, outcome.draft, profile, 200, { notice: { kind: "success", message: STARTED } }, STARTED_ENDED);
      } catch (error) {
        return failed(error, "start");
      }
    },

    async show(req, draftId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isId(draftId)) return notFound();
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      if (draft.status !== "DRAFT") return toReview(draft.id);
      return draftPage(who, draft, await visible(draft.programLocationId), 200, {}, OPENED_ENDED);
    },

    async save(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, ENDED, true);
      if (!isId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        if (draft.status !== "DRAFT") return lockedRefusal(who, draft, "answers");
        const form = readAnswers(draft.questions, body);
        const profile = await visible(draft.programLocationId);
        const unavailable = (found) => draftPage(who, found, null, 409, {
          notice: { kind: "error", message: "This program isn't available right now, so your changes were not saved. Your saved answers are shown below." },
        }, ENDED);
        if (!profile) return unavailable(draft);
        // A form shown again (to fix an error or to verify it) keeps the revision it was made from, so a retry still
        // detects a newer save from another page before anything is replaced. A form with no usable revision is shown
        // beside the saved answers, so its next save replaces only what the participant has seen.
        const revision = readRevision(body?.revision);
        const again = revision === null ? { conflict: savedList(draft) } : { formRevision: revision };
        if (!sameSecret(text(body?.csrf), actionToken(`application:save:${draftId}`, who.token))) {
          return draftPage(who, draft, profile, 403, { values: form.values, ...again, notice: { kind: "error", message: "This form could not be verified, so your answers were not saved. Check them and choose Save draft again." } }, ENDED);
        }
        if (form.errors.length) return draftPage(who, draft, profile, 400, { values: form.values, ...again, errors: form.errors }, ENDED);
        if (revision === null) {
          return draftPage(who, draft, profile, 400, { values: form.values, ...again, notice: { kind: "error", message: "This form was out of date, so your answers were not saved. Your saved answers are shown above the form. Check your answers and choose Save draft again." } }, ENDED);
        }
        const outcome = await store.saveDraft({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, revision, answers: form.answers, clock });
        if (outcome.status === "session") return sessionEnded();
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: ENDED, notice: { kind: "error", message: "That application is no longer in your workspace, so your answers were not saved." } };
        if (outcome.status === "unavailable") return unavailable(outcome.draft);
        if (outcome.status === "locked") return lockedRefusal(who, outcome.draft, "answers");
        if (outcome.status === "stale") {
          return draftPage(who, outcome.draft, profile, 409, {
            values: form.values, conflict: savedList(outcome.draft),
            notice: { kind: "error", message: "This application was changed on another page, so your answers were not saved. Your saved answers are shown above the form, and your answers from this page are still in it. Choose Save draft to replace the saved answers with the ones in the form." },
          }, ENDED);
        }
        if (outcome.status === "unchanged") return draftPage(who, outcome.draft, profile, 200, { notice: { kind: "info", message: "There were no changes to save. Your application draft is saved." } }, ALREADY_ENDED);
        return draftPage(who, await reread(who, draftId, outcome.draft), profile, 200, { notice: { kind: "success", message: SAVED } }, SAVED_ENDED);
      } catch (error) {
        return failed(error, "save");
      }
    },

    async information(req, draftId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isId(draftId)) return notFound();
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      if (draft.status !== "DRAFT") return toReview(draft.id);
      return informationPage(who, draft, await visible(draft.programLocationId), 200, {}, OPENED_ENDED);
    },

    // Saves the application's own information. The same ownership, session, token and draft-revision checks as saving
    // answers; a copy also needs the profile still at the version the page showed.
    async saveInformation(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, ENDED, true);
      if (!isId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        if (draft.status !== "DRAFT") return lockedRefusal(who, draft, "information");
        const form = readPlanning(body);
        const copy = PLANNING_KEYS.filter((key) => list(body?.copy).includes(key));
        const choice = text(body?.release);
        const release = RELEASE_CHOICES.includes(choice) ? choice : "keep";
        const confirm = text(body?.confirm) === "yes";
        const typed = { values: form.values, copied: copy, releaseChoice: release };
        const profile = await visible(draft.programLocationId);
        const unavailable = (found) => informationPage(who, found, null, 409, {
          notice: { kind: "error", message: "This program isn't available right now, so your information was not saved. Your saved information is shown below." },
        }, ENDED);
        if (!profile) return unavailable(draft);
        const revision = readRevision(body?.revision);
        const profileRevision = readCount(body?.profileRevision);
        const again = revision === null ? { conflict: infoList(draft.info) } : { formRevision: revision };
        if (!sameSecret(text(body?.csrf), actionToken(`application:information:${draftId}`, who.token))) {
          return informationPage(who, draft, profile, 403, { ...typed, ...again, notice: { kind: "error", message: "This form could not be verified, so your information was not saved. Check it and choose Save your information again." } }, ENDED);
        }
        if (form.errors.length) return informationPage(who, draft, profile, 400, { ...typed, ...again, errors: form.errors }, ENDED);
        if (revision === null || ((copy.length || release === "profile") && profileRevision === null)) {
          return informationPage(who, draft, profile, 400, { ...typed, ...again, notice: { kind: "error", message: "This form was out of date, so your information was not saved. Check it and choose Save your information again." } }, ENDED);
        }
        const outcome = await store.saveInformation({
          tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, revision, profileRevision, values: form.data, copy, release, confirm, clock,
        });
        if (outcome.status === "session") return sessionEnded();
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: ENDED, notice: { kind: "error", message: "That application is no longer in your workspace, so your information was not saved." } };
        if (outcome.status === "unavailable") return unavailable(outcome.draft);
        if (outcome.status === "locked") return lockedRefusal(who, outcome.draft, "information");
        if (outcome.status === "profile-changed") {
          return informationPage(who, outcome.draft, profile, 409, {
            values: form.values, copied: [], releaseChoice: defaultRelease(outcome.draft), formRevision: revision,
            notice: { kind: "error", message: "Your planning information changed after this page opened, so nothing was copied or saved. Your profile's current values are shown below. Choose again what to copy." },
          }, ENDED);
        }
        if (outcome.status === "stale") {
          return informationPage(who, outcome.draft, profile, 409, {
            ...typed, conflict: infoList(outcome.draft.info),
            notice: { kind: "error", message: "This application was changed on another page, so your information was not saved. Your saved information is shown above the form, and what you entered on this page is still in it. Choose Save your information to replace the saved information with what is in the form." },
          }, ENDED);
        }
        if (outcome.status === "unchanged") return informationPage(who, outcome.draft, profile, 200, { notice: { kind: "info", message: "There were no changes to save. Your information in this application is saved." } }, ALREADY_ENDED);
        const saved = await reread(who, draftId, outcome.draft);
        const message = outcome.confirmDeferred
          ? "Copied from your profile and saved in this application only. Check the copied information below, then confirm you reviewed it and save again."
          : outcome.cleared ? "Your information is saved in this application only. Because it changed, it needs your confirmation again: tick I reviewed this information for this application and save. It has not been sent."
          : isReviewed(saved) ? "Your information is saved and confirmed for this application. Only you can see it. It has not been sent."
            : "Your information is saved in this application only. Only you can see it. It has not been sent.";
        return informationPage(who, saved, profile, 200, { notice: { kind: "success", message } }, SAVED_ENDED);
      } catch (error) {
        return failed(error, "information save");
      }
    },

    async review(req, draftId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isId(draftId)) return notFound();
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      return reviewPage(who, draft, await visible(draft.programLocationId));
    },

    // Explicit approval of the exact version the review page showed (its revision), with the confirmation box.
    async approve(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, APPROVE_ENDED, true);
      if (!isId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        if (!profile) return reviewPage(who, draft, null, 409, { notice: { kind: "error", message: "This program isn't available right now, so your application was not approved." } }, APPROVE_ENDED);
        const refused = (status, message, extra = {}) => reviewPage(who, draft, profile, status, { notice: { kind: "error", message }, ...extra }, APPROVE_ENDED);
        if (!sameSecret(text(body?.csrf), actionToken(`application:approve:${draftId}`, who.token))) {
          return refused(403, "This form could not be verified, so your application was not approved. Check it and try again.");
        }
        const revision = readRevision(body?.revision);
        if (revision === null) return refused(400, "This page was out of date, so your application was not approved. Check the application below and try again.");
        if (text(body?.confirm) !== "yes") {
          return reviewPage(who, draft, profile, 400, { errors: [{ field: "confirm", message: "Check the box to confirm you reviewed the recipient, your information and your answers." }] }, APPROVE_ENDED);
        }
        const outcome = await store.approve({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, revision, clock });
        if (outcome.status === "session") return sessionEnded(APPROVE_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: APPROVE_ENDED, notice: { kind: "error", message: "That application is no longer in your workspace, so it was not approved." } };
        const latest = await reread(who, draftId, outcome.draft);
        const again = (status, kind, message, shown = profile) => reviewPage(who, latest, shown, status, { notice: { kind, message } }, APPROVE_ENDED);
        if (outcome.status === "approved") return reviewPage(who, latest, profile, 200, { notice: { kind: "success", message: "Approved — awaiting staff submission. Nothing has been sent yet." } }, APPROVED_ENDED);
        if (outcome.status === "already") return reviewPage(who, latest, profile, 200, { notice: { kind: "info", message: "This application is already approved. Nothing has been sent yet." } }, UNCHANGED_ENDED);
        if (outcome.status === "submitted") return reviewPage(who, latest, profile, 409, { notice: { kind: "info", message: "Your application was already entered into DOC review." } }, UNCHANGED_ENDED);
        if (outcome.status === "returned") return reviewPage(who, latest, profile, 409, { notice: { kind: "info", message: "This version was returned for correction, so it can't be approved. Start a correction to edit a new copy, then approve that." } }, UNCHANGED_ENDED);
        if (outcome.status === "stale") return again(409, "error", "Your application changed on another page, so it was not approved. Check the saved application below, then review and approve it again.");
        if (outcome.status === "unavailable") return again(409, "error", "This program isn't available right now, so your application was not approved.", null);
        if (outcome.status === "form-superseded") return again(409, "error", `${FORM_SUPERSEDED(latest.version.versionNumber)} Your application was not approved.`);
        if (outcome.status === "incomplete") return again(409, "error", "Your application isn't complete, so it was not approved. What's still needed is listed below.");
        // "program" or "permission": approval needs what a new application needs.
        return again(403, "error", `${applicationStartReason(outcome)} Your application was not approved.`);
      } catch (error) {
        return failed(error, "approval");
      }
    },

    // Make changes: revoke an unused approval (or clear an expired one) and edit the same content as a draft.
    async makeChanges(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, CHANGES_ENDED, true);
      if (!isId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        const consentId = text(body?.consent);
        if (!consentId || !isId(consentId) || !sameSecret(text(body?.csrf), actionToken(changesAction(draftId, consentId), who.token))) {
          return reviewPage(who, draft, profile, 403, { notice: { kind: "error", message: "This request could not be verified, so nothing was changed. Try again." } }, UNCHANGED_ENDED);
        }
        const outcome = await store.makeChanges({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, consentId: consentId.toLowerCase(), clock });
        if (outcome.status === "session") return sessionEnded(CHANGES_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: CHANGES_ENDED, notice: { kind: "error", message: "That application is no longer in your workspace." } };
        const latest = await reread(who, draftId, outcome.draft);
        if (outcome.status === "submitted") {
          return reviewPage(who, latest, profile, 409, { notice: { kind: "error", message: "An authorized COIII already entered your application into DOC review, so it can't be changed here. Nothing has been sent to the program." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "returned") {
          return reviewPage(who, latest, profile, 409, { notice: { kind: "error", message: "This version was returned for correction and is kept as it was. Start a correction to edit a new copy. Nothing has been sent." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "stale") {
          // This page showed an earlier approval. The current one is kept and shown; nothing was changed.
          return reviewPage(who, latest, profile, 409, { notice: { kind: "error", message: "This application was approved again on another page, so nothing was changed. Your current approval is shown below." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "editable") return toDraft(draftId);
        const message = outcome.revoked
          ? "Your approval was withdrawn. Nothing was sent. Edit your application, then review and approve it again."
          : "Your expired approval was cleared. Nothing was sent. Edit your application, then review and approve it again.";
        return draftPage(who, latest, profile, 200, { notice: { kind: "success", message } }, REOPENED_ENDED);
      } catch (error) {
        return failed(error, "change");
      }
    },

    // Withdraw an application that is in DOC review or approved for delivery and has not been delivered. Withdrawal after
    // delivery is not available here. Delivery and withdrawal lock the same rows, so exactly one of them wins a race.
    async answerOffer(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, WITHDRAW_ENDED, true);
      if (!isId(draftId)) return notFound();
      const { offerId, revision, kind } = body ?? {};
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      const profile = await visible(draft.programLocationId);
      const error = (code, message) => reviewPage(who, draft, profile, code, { notice: { kind: "error", message } });
      if (!isId(offerId) || typeof revision !== "string" || !sameSecret(text(body.csrf), actionToken(offerAction(draftId, offerId, revision), who.token))) {
        return error(403, "Open the offer again to verify your response.");
      }
      const question = typeof body.question === "string" ? body.question.trim() : "";
      if (!["Proceed", "Decline", "Question"].includes(kind) || body.confirm !== "yes" ||
        (kind === "Question" ? !question || question.length > 1000 || question.includes("\0") : !!question)) {
        return error(400, "Confirm one choice. Only include a message when asking a question (up to 1,000 characters).");
      }
      const status = await store.answerOffer({ accountId: who.accountId, tokenHash: tokenDigest(who.token), draftId, offerId, revision, kind, question, clock });
      if (status === "session") return sessionEnded("Your session ended. No response was saved.");
      if (status === "overdue") return error(409, "The deadline passed. Ask the program to confirm availability.");
      if (status === "paused") return error(409, "Communication is paused. Contact your COIII.");
      if (status !== "saved") return error(409, "Your offer or response changed. Check the latest version.");
      return { kind: "redirect", location: reviewPath(draftId) + "#offer" };
    },

    async withdraw(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, WITHDRAW_ENDED, true);
      if (!isId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        const inboxId = text(body?.inboxId);
        if ((inboxId && body?.confirm !== "yes") || !sameSecret(text(body?.csrf), actionToken(withdrawAction(draftId) + (inboxId ? ":" + inboxId : ""), who.token))) {
          return reviewPage(who, draft, profile, 403, { notice: { kind: "error", message: "This request could not be verified, so nothing was withdrawn. Try again." } }, WITHDRAW_ENDED);
        }
        const outcome = await store.withdraw({ inboxId, tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, clock });
        if (outcome.status === "session") return sessionEnded(WITHDRAW_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: WITHDRAW_ENDED, notice: { kind: "error", message: "That application is no longer in your workspace." } };
        const latest = await reread(who, draftId, outcome.draft ?? draft);
        const page = (code, kind, message) => reviewPage(who, latest, profile, code, { notice: { kind, message } }, WITHDRAW_ENDED);
        if (outcome.status === "requested") return page(200, "success", "Withdrawal requested. DOC will review the notice for the program.");
        if (outcome.status === "withdrawn") return page(200, "success", `You withdrew this application on ${dateTime(outcome.withdrawnAt)}. It was not delivered to the program, and it won't be.`);
        if (outcome.status === "already") return page(200, "info", `You already withdrew this application on ${dateTime(outcome.withdrawnAt)}. It was not delivered.`);
        if (outcome.status === "delivered") return page(409, "error", `This application was delivered to the program on ${dateTime(outcome.deliveredAt)}, so you must confirm a separate withdrawal request below.`);
        if (outcome.status === "decided") return page(409, "error", "DOC review already returned or didn't approve this version, so there is nothing to withdraw. Nothing was sent to the program.");
        return page(409, "error", "This application hasn't been entered into DOC review. To change it, use Make changes.");
      } catch (error) {
        return failed(error, "withdrawal");
      }
    },

    // Start the correction of a version DOC review returned: a new draft that holds copies of the returned answers and
    // information. The returned version, its approval and the reviewer's decision are never changed. The copy needs a
    // fresh confirmation, a fresh approval and a fresh submission by a COIII before it reaches DOC review again.
    async correct(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, CORRECT_ENDED, true);
      if (!isId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        const refused = (status, message, kind = "error") => reviewPage(who, draft, profile, status, { notice: { kind, message } }, UNCHANGED_ENDED);
        if (!sameSecret(text(body?.csrf), actionToken(`application:correct:${draftId}`, who.token))) {
          return refused(403, "This request could not be verified, so no correction was started. Try again.");
        }
        const outcome = await store.startCorrection({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, clock });
        if (outcome.status === "session") return sessionEnded(CORRECT_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: CORRECT_ENDED, notice: { kind: "error", message: "That application is no longer in your workspace." } };
        if (outcome.status === "exists") return toDraft(outcome.draft.id);
        if (outcome.status === "not-returned") return refused(409, "This application isn't waiting for a correction.", "info");
        if (outcome.status === "unavailable") return refused(409, "This program isn't available right now, so no correction was started. Your returned version is kept.");
        if (outcome.status === "form-superseded") {
          return refused(409, `The program published a newer version of its application form. A correction stays on version ${draft.version.versionNumber}, and moving it to the newer version isn't available in SteadRoute yet, so no correction was started. Your returned version is kept.`);
        }
        const note = outcome.releaseDropped ? " Your release date wasn't copied because your profile now records a different one. Copy it from Your information if you want it included." : "";
        return draftPage(who, outcome.draft, await visible(outcome.draft.programLocationId), 200, {
          notice: { kind: "success", message: `Your correction is started as a new draft with your earlier answers and information. Read the reviewer's reason below, edit what needs changing, confirm your information again, then review and approve it. Nothing has been sent.${note}` },
        }, CORRECTED_ENDED);
      } catch (error) {
        return failed(error, "correction");
      }
    },

    async planning(req) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      const planning = await store.readPlanning(who.accountId);
      if (!planning) return notFound();
      return planningPage(who, planning, 200, {}, OPENED_ENDED);
    },

    // Saves the participant's own planning information from the version the page showed. No draft changes.
    async savePlanning(req, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, PLANNING_ENDED, true);
      try {
        const planning = await store.readPlanning(who.accountId);
        if (!planning) return notFound();
        const form = readPlanning(body);
        const revision = readCount(body?.revision);
        const again = revision === null ? { conflict: infoList(planning) } : { formRevision: revision };
        if (!sameSecret(text(body?.csrf), actionToken("planning:save", who.token))) {
          return planningPage(who, planning, 403, { values: form.values, ...again, notice: { kind: "error", message: "This form could not be verified, so your planning information was not saved. Check it and choose Save planning information again." } }, PLANNING_ENDED);
        }
        if (form.errors.length) return planningPage(who, planning, 400, { values: form.values, ...again, errors: form.errors }, PLANNING_ENDED);
        if (revision === null) {
          return planningPage(who, planning, 400, { values: form.values, ...again, notice: { kind: "error", message: "This form was out of date, so your planning information was not saved. Your saved information is shown above the form. Check it and choose Save planning information again." } }, PLANNING_ENDED);
        }
        const outcome = await store.savePlanning({ tokenHash: tokenDigest(who.token), accountId: who.accountId, revision, values: form.data, clock });
        if (outcome.status === "session") return sessionEnded(PLANNING_ENDED);
        if (outcome.status === "stale") {
          return planningPage(who, outcome.planning, 409, {
            values: form.values, conflict: infoList(outcome.planning),
            notice: { kind: "error", message: "Your planning information was changed on another page, so it was not saved. Your saved information is shown above the form, and what you entered on this page is still in it. Choose Save planning information to replace the saved information with what is in the form." },
          }, PLANNING_ENDED);
        }
        if (outcome.status === "unchanged") return planningPage(who, outcome.planning, 200, { notice: { kind: "info", message: "There were no changes to save." } }, PLANNING_SAVED_ENDED);
        return planningPage(who, outcome.planning, 200, { notice: { kind: "success", message: PLANNING_SAVED } }, PLANNING_SAVED_ENDED);
      } catch (error) {
        return failed(error, "planning save");
      }
    },
  };
}

// Stand-in when application drafts are not composed (the in-memory demo, or no participant access): no controls.
export const NO_APPLICATION_DRAFTS = Object.freeze({
  enabled: false,
  forProfile: async () => null,
  workspace: async () => [],
});
