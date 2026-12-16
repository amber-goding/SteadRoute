// Participant questions: private drafts, final review and approval (PRD sections 12, 13, 15 and 23; wireframes 04, 05,
// 09 and 10).
//
// From an eligible program profile, a signed-in participant chooses one of the controlled topics, writes a question and
// saves it as a private draft. They reopen, edit or discard it from My workspace. Saving sends nothing: it creates no
// conversation, consent, review case, queue task, delivery or provider notification.
//
// When the draft is ready, the participant opens the final review page (recipient program and location, topic and the
// full question) and explicitly approves that exact saved version. Approval locks it and starts the original 24-hour
// window in which an authorized COIII at the participant's current facility may enter it into DOC review
// (src/staff/inquiry-submissions.js). Approval itself sends nothing. Make changes revokes an unused approval and returns
// the same text as an editable draft, which needs a fresh approval. An approval whose window passed is not usable: the
// question is kept, and the participant can approve it again or make changes. Once staff enter it into review, the
// participant sees "Awaiting DOC review" and the question no longer changes here. Nothing reaches a provider.
//
// Starting a NEW draft, and approving one, needs at the action: a live participant session; a program that is
// published, current, provider managed, participating, has its question setting on and has an active verified
// representative; and the participant's effective question permission (facility setting AND their own permission at
// their current facility). An existing draft is kept whatever happens to those permissions (PRD section 12: capability
// changes do not erase drafts): it can still be opened, edited and discarded. Editing needs the program to be shown (a
// current published listing), because the draft page names the exact program and location; a draft whose listing is
// no longer shown can be read and discarded, and opens normally again if the listing returns.
//
// Every request starts from the participant session cookie; the participant is never taken from the request. Each form
// carries a token bound to the session, the action and the exact program or draft, and a change also carries the draft
// revision it was made from. The question text travels only in POST bodies and is never put in a URL or a log line.
import { actionToken } from "../auth/browser-tokens.js";
import { sameSecret, tokenDigest } from "../auth/secrets.js";
import { WARNING_MS } from "../auth/participant-auth.js";
import { findVisibleProfile, isProgramLocationId } from "../catalog/profile.js";
import { isSearchable } from "../catalog/search.js";
import { consentUsable } from "../inquiries/consent.js";
import { stackFrames } from "../log-safety.js";
import { dateTime } from "../catalog/format.js";

export const INQUIRY_TOPICS = Object.freeze([
  Object.freeze({ value: "ELIGIBILITY", label: "Who the program accepts" }),
  Object.freeze({ value: "COSTS", label: "Costs and payment" }),
  Object.freeze({ value: "EMPLOYMENT", label: "Employment rules" }),
  Object.freeze({ value: "DAILY_RULES", label: "Daily rules, outings and visits" }),
  Object.freeze({ value: "SERVICES", label: "Services and accessibility" }),
  Object.freeze({ value: "TRANSPORTATION", label: "Transportation" }),
  Object.freeze({ value: "APPLYING", label: "Openings and applying" }),
  Object.freeze({ value: "OTHER", label: "Something else about this program" }),
]);
const TOPIC_LABELS = new Map(INQUIRY_TOPICS.map((topic) => [topic.value, topic.label]));
export const topicLabel = (value) => TOPIC_LABELS.get(value) ?? "Question";

export const QUESTION_MAX = 1000;
// Control characters other than line feed and tab (the database CHECK refuses the same set).
const CONTROL = /[\u0001-\u0008\u000B-\u001F\u007F]/;
const isDraftId = isProgramLocationId; // both are UUIDs

// The DOC review decision's stage for a submitted question (src/staff/inquiry-reviews.js).
const DECIDED_STAGES = Object.freeze({
  APPROVED_FOR_DELIVERY: "review-approved",
  RETURNED_FOR_CORRECTION: "returned",
  REJECTED: "rejected",
});

// The stage of a participant's question, at `now`: "draft" (editable), "approved" (locked, approval still usable),
// "expired" (locked, approval window passed before staff submitted it), "submitted" (awaiting DOC review), or, once a
// reviewer decided, "review-approved" (approved for delivery: its delivery status is review.delivery), "withdrawn" (the
// participant took it back before delivery), "returned" (returned for correction) or
// "rejected".
export function questionStage(draft, now) {
  if (draft.status === "SUBMITTED" && draft.review?.withdrawal) return "withdrawn";
  if (draft.status === "SUBMITTED") return DECIDED_STAGES[draft.review?.status] ?? "submitted";
  if (draft.status === "APPROVED") return draft.consent && consentUsable(draft.consent, now) ? "approved" : "expired";
  return "draft";
}

// A question that entered DOC review: it never changes here again, whatever the decision.
export const inReview = (stage) => stage === "submitted" || stage === "withdrawn" || Object.values(DECIDED_STAGES).includes(stage);

// Status wording shared by the workspace, the program profile and the question page.
export const STAGE_LABELS = Object.freeze({
  draft: "Draft · Not sent",
  approved: "Approved — awaiting staff submission",
  expired: "Approval expired · Not sent",
  submitted: "Awaiting DOC review",
  "review-approved": "Approved in DOC review",
  withdrawn: "Withdrawn by you · Not delivered",
  returned: "Returned for correction · Not sent",
  rejected: "Not approved in DOC review · Not sent",
});

const text = (value) => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : null;
};
const lineBreaks = (value) => value.replace(/\r\n?/g, "\n");

// The topic and question from a posted form. `values` is what to show again in the form (line breaks normalized,
// otherwise as typed); `clean` is what may be stored, or null with field errors.
export function readDraftForm(body) {
  const topic = text(body?.topic) ?? "";
  const typed = lineBreaks(text(body?.question) ?? "");
  const question = typed.trim();
  const errors = [];
  if (!TOPIC_LABELS.has(topic)) errors.push({ field: "topic", message: "Choose a topic for your question." });
  const length = [...question].length;
  if (length === 0) errors.push({ field: "question", message: "Write your question." });
  else if (length > QUESTION_MAX) errors.push({ field: "question", message: `Shorten your question to ${QUESTION_MAX} characters or fewer. It has ${length} characters now.` });
  else if (CONTROL.test(question)) errors.push({ field: "question", message: "Your question has hidden formatting characters that can't be saved. Retype the part you pasted and try again." });
  return { values: { topic: TOPIC_LABELS.has(topic) ? topic : "", question: typed }, clean: errors.length ? null : { topic, question }, errors };
}

// A form revision: a positive whole number, or null.
function readRevision(value) {
  const v = text(value);
  return v !== null && /^[1-9]\d{0,8}$/.test(v) ? Number(v) : null;
}

const PROGRAM_REASONS = Object.freeze({
  unavailable: "This program isn't available right now.",
  research: "This is a research listing. The program doesn't take questions through SteadRoute.",
  paused: "This program has paused new questions in SteadRoute.",
  closed: "This program doesn't take questions through SteadRoute right now.",
  "no-representative": "No one at this program can receive questions through SteadRoute right now.",
});

// Plain wording for why a new question can't be started. Facility and personal permission are explained separately;
// an inactive account, facility or agency never reaches this point (the session check refuses it first).
export function startReason(problem) {
  if (!problem || problem.status === "ok") return null;
  if (problem.status === "program") return PROGRAM_REASONS[problem.reason] ?? PROGRAM_REASONS.unavailable;
  if (problem.blockers.includes("facility-setting-off")) return "Your facility isn't allowing new questions right now.";
  if (problem.blockers.some((b) => b === "participant-off" || b === "no-participant-record")) return "Your COIII needs to turn on questions for you before you can start one.";
  return "New questions aren't available for your account right now.";
}

const SAVED = "Draft saved. Only you can see it. It has not been sent.";
const ENDED = "Your session ended, so nothing was saved. Your last saved draft is kept. Sign in again to continue.";
// What the signed-out page says when the session ends between the start of a request and its page (see `view`). Each
// response picks the wording that is true for what already happened: nothing changed, the draft was already saved, or
// a save, discard, approval or Make changes succeeded just before the session ended.
const OPENED_ENDED = "Your session ended. Sign in again to continue.";
const ALREADY_ENDED = "Your session ended. Your draft is saved, and only you can see it. Sign in again to continue.";
const SAVED_ENDED = "Your draft was saved, then your session ended. Only you can see it, and it has not been sent. Sign in again to continue.";
const DISCARD_ENDED = "Your session ended, so the draft was not discarded. Sign in again to continue.";
const DISCARDED_ENDED = "Your draft was discarded, then your session ended. Sign in again to continue.";
const UNCONFIRMED_ENDED = "Your session ended, and we couldn't confirm your last change. Sign in again, then open your draft from your workspace to check it.";
const APPROVE_ENDED = "Your session ended, so your question was not approved. Your saved draft is kept. Sign in again to continue.";
const APPROVED_ENDED = "Your question was approved, then your session ended. Nothing has been sent. Sign in again to see it.";
const WITHDRAW_ENDED = "Your session ended, so nothing was withdrawn. Sign in again to check your question.";
const CHANGES_ENDED = "Your session ended, so your approval was not changed. Sign in again to continue.";
const REOPENED_ENDED = "Your approval was withdrawn and your question is a draft again, then your session ended. Nothing was sent. Sign in again to edit it.";
const UNCHANGED_ENDED = "Your session ended. Nothing was changed. Sign in again to continue.";

// The Make changes form's action name: the question and the exact approval the page showed.
const changesAction = (draftId, consentId) => `inquiry:changes:${draftId}:${consentId}`;
export const withdrawPath = (id) => `/participant/questions/${id}/withdraw`;
const withdrawAction = (draftId) => `inquiry:withdraw:${draftId}`;

const programOf = (profile) => {
  const l = profile.listing;
  return { programLocationId: l.programLocationId, programName: l.programName, organizationName: l.organizationName, city: l.city, state: l.state, listingType: l.listingType, isFictional: l.isFictional };
};

export function createInquiryDrafts({ store, auth, catalog, cookies, logger = null }) {
  // The clocks a write reads at its decision (after its locks, and again on every retry), not when the request arrived.
  const clock = Object.freeze({ now: () => auth.now(), catalogNow: () => catalog.now() });

  // { token, ...session } for a live, eligible participant session; { ended } when a cookie no longer works; null
  // when there is no cookie.
  async function current(req) {
    const token = cookies.sessionToken(req);
    const session = token ? await auth.readSession(token) : null;
    if (session) return { token, ...session };
    return token ? { ended: true } : null;
  }

  // Signed out: an ended session or any change request is 401; simply opening a page without a cookie is 200.
  const signedOut = (who, message, change = false) => ({
    kind: "signed-out",
    status: who?.ended || change ? 401 : 200,
    message: who?.ended ? message ?? "Your session ended. Sign in again to continue." : change ? "Sign in to save a question." : "Sign in to use your questions.",
  });
  const sessionEnded = (message = ENDED) => ({ kind: "signed-out", status: 401, message });
  const notFound = () => ({ kind: "not-found" });
  const toQuestion = (draftId) => ({ kind: "redirect", location: `/participant/questions/${draftId}` });

  // The participant's session clock for the question pages. At expiry the page moves to /participant (never reloads a
  // posted page), and unsaved text is not kept on a shared device.
  function sessionLocals(session) {
    return {
      expiresIn: session.expiresIn, warningMs: WARNING_MS, absoluteFirst: session.absoluteFirst,
      warningMessage: session.absoluteFirst
        ? "Your session is about to end. Save your draft now. You'll need to sign in again after it ends."
        : "Your session is about to end. Save your draft to keep your changes and stay signed in.",
      facility: session.facility, scripts: ["/assets/js/participant-session.js"],
    };
  }

  // The final session check before any question page (the draft form, the final review, the approved or submitted
  // question, or the discard confirmation) is rendered. The session is read again here, after any write, so the clock
  // shown includes a save. A session that ended since the request began gets the signed-out response, never a page
  // built from the earlier session: no draft text, no entered text and no session clock. `ended` is that response's
  // wording, chosen by the caller.
  async function view(who, status, viewName, locals, ended) {
    if (typeof ended !== "string") throw new TypeError("Every question page names its signed-out wording.");
    const fresh = await auth.readSession(who.token);
    if (!fresh) return { kind: "signed-out", status: 401, message: ended };
    return {
      kind: "render", status, view: viewName,
      locals: {
        ...sessionLocals(fresh),
        topics: INQUIRY_TOPICS, topicLabel, questionMax: QUESTION_MAX, stageLabels: STAGE_LABELS,
        notice: null, errors: [], conflict: null, unsaved: null, startNote: null, formRevision: null, reviewUrl: null,
        stage: "draft", consent: null, review: null, changesCsrf: null,
        ...locals,
      },
    };
  }

  const render = (who, status, locals, ended) => view(who, status, "participant/question", locals, ended);

  function failed(error, what) {
    logger?.error(`Question draft ${what} failed`, { errorName: error?.name, errorCode: error?.code, frames: stackFrames(error) });
    return { kind: "workspace", status: 503, endedMessage: UNCONFIRMED_ENDED, notice: { kind: "error", message: "We couldn't confirm that change, so your question may not have changed. Open it from your workspace to check, then try again." } };
  }

  // Whether this draft could be approved now, and the page's note about sending. A permission or program change after
  // saving keeps the draft.
  async function sendState(who, programLocationId) {
    const check = await store.startCheck({ accountId: who.accountId, programLocationId, now: auth.now(), catalogNow: catalog.now() });
    const reason = startReason(check);
    return reason
      ? { canApprove: false, note: `${reason} Your draft is kept, and you can still edit or discard it.` }
      : { canApprove: true, note: "When your question is ready, review and approve it. Approval doesn't send it: an authorized COIII at your facility then submits it for DOC review." };
  }

  async function editPage(who, draft, profile, status, extra, ended) {
    const send = await sendState(who, draft.programLocationId);
    return render(who, status, {
      pageTitle: `Question for ${profile.listing.programName}`, mode: "edit", program: programOf(profile), draft,
      values: { topic: draft.topic, question: draft.question },
      csrf: actionToken(`inquiry:save:${draft.id}`, who.token), discardUrl: `/participant/questions/${draft.id}/discard`,
      startNote: send.note, reviewUrl: send.canApprove ? `/participant/questions/${draft.id}/review` : null,
      ...extra,
    }, ended);
  }

  // A draft whose listing is no longer shown: read-only, with discard. No program name, location or listing content.
  function readOnlyPage(who, draft, status, extra, ended) {
    return render(who, status, {
      pageTitle: "Question draft", mode: "unavailable", program: null, draft,
      values: { topic: draft.topic, question: draft.question }, discardUrl: `/participant/questions/${draft.id}/discard`,
      ...extra,
    }, ended);
  }

  // An approved (locked), expired, submitted or decided question. Read only; an approved or expired one offers Make
  // changes, and an expired one also offers a fresh approval. A question in or after DOC review shows its stage and,
  // once decided, the outcome and the reviewer's reason. The program's details are shown only while its listing is shown.
  function lockedPage(who, draft, profile, status, extra, ended) {
    const stage = questionStage(draft, auth.now());
    const program = profile ? programOf(profile) : null;
    const title = stage === "submitted" ? "Question awaiting DOC review" : inReview(stage) ? "DOC review of your question" : "Your approved question";
    return render(who, status, {
      pageTitle: title, mode: stage, stage, program, draft,
      values: { topic: draft.topic, question: draft.question }, consent: draft.consent ?? null, review: draft.review ?? null,
      // Make changes names the exact approval this page shows; its token is bound to that approval too.
      correctionToken: stage === "returned" ? actionToken("question:correct:" + draft.id, who.token) : null,
      changesCsrf: inReview(stage) || !draft.consent ? null : actionToken(changesAction(draft.id, draft.consent.id), who.token),
      reviewUrl: stage === "expired" && program ? `/participant/questions/${draft.id}/review` : null,
      // Delivery status after DOC approval, and the control that takes the question back while it isn't delivered.
      delivery: draft.review?.delivery ?? null,
      withdrawUrl: canWithdraw(draft, stage) ? withdrawPath(draft.id) : null,
      withdrawCsrf: canWithdraw(draft, stage) ? actionToken(withdrawAction(draft.id) + (draft.review?.delivery?.inboxId ? ":" + draft.review.delivery.inboxId : ""), who.token) : null,
      ...extra,
    }, ended);
  }

  // Withdrawal is offered while the question is in review or approved. Delivered items require a separate confirmation.
  const canWithdraw = (draft, stage) => stage === "submitted" || (stage === "review-approved" && !!draft.review?.delivery?.canWithdraw);

  // The page for this question at its current stage.
  function questionPage(who, draft, profile, status, extra, ended) {
    if (draft.status !== "DRAFT") return lockedPage(who, draft, profile, status, extra, ended);
    return profile ? editPage(who, draft, profile, status, extra, ended) : readOnlyPage(who, draft, status, extra, ended);
  }

  // The final review page (wireframe 09): the exact recipient, topic and full question, and the approval statement.
  async function reviewPage(who, draft, profile, status, extra, ended) {
    const send = await sendState(who, draft.programLocationId);
    return view(who, status, "participant/question-review", {
      pageTitle: `Review your question for ${profile.listing.programName}`, program: programOf(profile), draft,
      stage: questionStage(draft, auth.now()), consent: draft.consent ?? null,
      canApprove: send.canApprove, reason: send.canApprove ? null : send.note,
      csrf: actionToken(`inquiry:approve:${draft.id}`, who.token), backUrl: `/participant/questions/${draft.id}`,
      ...extra,
    }, ended);
  }

  async function visible(programLocationId) {
    return findVisibleProfile(catalog, programLocationId, { now: catalog.now() });
  }

  // Re-reads a question after a write, for its page (it carries the open approval and review times).
  const reread = async (who, draftId, fallback) => (await store.getDraft(who.accountId, draftId)) ?? fallback;

  return {
    enabled: true,

    // The questions part of a program profile. `program` is the program's effective availability now (null when it can
    // take questions, otherwise the reason: for example, no active verified representative while the question setting is
    // still on); the profile's wording and its sign-in or ask action both follow it. Signed out: nothing more. Signed
    // in: the participant's question for this program at its stage (whatever the program's or the participant's
    // permissions are now), or whether a new question can be started and why not.
    async forProfile(req, profile) {
      const programLocationId = profile.listing.programLocationId;
      const times = { now: auth.now(), catalogNow: catalog.now() };
      const who = await current(req);
      const draft = who && !who.ended ? await store.openDraftFor(who.accountId, programLocationId) : null;
      if (!who || who.ended || draft) {
        const program = await store.programCheck({ programLocationId, ...times });
        return draft
          ? { signedIn: true, program, draft, stage: questionStage(draft, times.now), draftUrl: `/participant/questions/${draft.id}` }
          : { signedIn: false, program };
      }
      const check = await store.startCheck({ accountId: who.accountId, programLocationId, ...times });
      const reason = startReason(check);
      return {
        signedIn: true, program: check.status === "program" ? check.reason : null, draft: null,
        canStart: !reason, reason, newUrl: `/participant/questions/new/${programLocationId}`,
      };
    },

    // My workspace: the participant's questions, most recently edited first, each with its stage. A question whose
    // listing is not shown now is a minimal entry with no program details.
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
          id: draft.id, topic: topicLabel(draft.topic), lastEditedAt: draft.lastEditedAt, available: !!listing, listing: listing ?? null,
          stage: questionStage(draft, at), consent: draft.consent ?? null, review: draft.review ?? null,
        };
      });
    },

    async newForm(req, programLocationId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isProgramLocationId(programLocationId)) return notFound();
      const profile = await visible(programLocationId);
      if (!profile) return { kind: "program-unavailable" };
      const draft = await store.openDraftFor(who.accountId, programLocationId);
      if (draft) return toQuestion(draft.id);
      const reason = startReason(await store.startCheck({ accountId: who.accountId, programLocationId, now: auth.now(), catalogNow: catalog.now() }));
      return render(who, reason ? 403 : 200, {
        pageTitle: `Ask ${profile.listing.programName} a question`, mode: reason ? "blocked" : "new", program: programOf(profile), draft: null,
        values: { topic: "", question: "" }, reason, csrf: actionToken(`inquiry:start:${programLocationId}`, who.token),
      }, OPENED_ENDED);
    },

    async create(req, programLocationId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, ENDED, true);
      if (!isProgramLocationId(programLocationId)) return notFound();
      try {
        const form = readDraftForm(body);
        const profile = await visible(programLocationId);
        if (!profile) return { kind: "program-unavailable" };
        const base = { pageTitle: `Ask ${profile.listing.programName} a question`, program: programOf(profile), draft: null, csrf: actionToken(`inquiry:start:${programLocationId}`, who.token) };
        if (!sameSecret(text(body?.csrf), base.csrf)) {
          return render(who, 403, { ...base, mode: "new", values: form.values, notice: { kind: "error", message: "This form could not be verified, so your question was not saved. Check it and choose Save draft again." } }, ENDED);
        }
        if (!form.clean) return render(who, 400, { ...base, mode: "new", values: form.values, errors: form.errors }, ENDED);
        const outcome = await store.startDraft({
          tokenHash: tokenDigest(who.token), accountId: who.accountId, programLocationId, ...form.clean, clock,
        });
        if (outcome.status === "session") return sessionEnded();
        if (outcome.status === "program" || outcome.status === "permission") {
          return render(who, 403, { ...base, mode: "blocked", values: form.values, reason: startReason(outcome), unsaved: form.values,
            notice: { kind: "error", message: "Your question was not saved." } }, ENDED);
        }
        if (outcome.status === "exists" && outcome.draft.status !== "DRAFT") {
          // An approved question or one awaiting DOC review already exists for this program. It is shown as it is.
          return lockedPage(who, await reread(who, outcome.draft.id, outcome.draft), profile, 409, {
            unsaved: form.values,
            notice: { kind: "error", message: "You already have a question for this program, so this text was not saved. Your question is shown below." },
          }, ENDED);
        }
        if (outcome.status === "exists" && outcome.draft.topic === form.clean.topic && outcome.draft.question === form.clean.question) {
          // The same form sent again (for example, after a refresh): it is already saved.
          return editPage(who, outcome.draft, profile, 200, { notice: { kind: "info", message: "This question is already saved as your draft." } }, ALREADY_ENDED);
        }
        if (outcome.status === "exists") {
          // Another page started a draft for this program first. Show it beside what was typed; saving replaces it.
          return editPage(who, outcome.draft, profile, 409, {
            values: form.values, conflict: outcome.draft,
            notice: { kind: "error", message: "You already have a draft question for this program, so this text was not saved. Your saved draft is shown below. Choose Save draft to replace it with the text in the form, or open your workspace to keep it." },
          }, ENDED);
        }
        return editPage(who, outcome.draft, profile, 200, { notice: { kind: "success", message: SAVED } }, SAVED_ENDED);
      } catch (error) {
        return failed(error, "start");
      }
    },

    async correct(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, ENDED, true);
      if (!isDraftId(draftId) || !sameSecret(text(body?.csrf), actionToken("question:correct:" + draftId, who.token))) return notFound();
      const original = await store.getDraft(who.accountId, draftId);
      if (!original || original.review?.status !== "RETURNED_FOR_CORRECTION") return notFound();
      const programLocationId = original.programLocationId;
      const result = await store.startDraft({ tokenHash: tokenDigest(who.token), accountId: who.accountId, programLocationId, correctsId: draftId, clock });
      if (result.status === "session") return sessionEnded();
      if (result.status === "missing") return notFound();
      if (result.status === "permission" || result.status === "program") return questionPage(who, original, await visible(programLocationId), 403,
        { notice: { kind: "error", message: startReason(result) } }, ENDED);
      return toQuestion(result.draft.id);
    },

    async show(req, draftId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isDraftId(draftId)) return notFound();
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      return questionPage(who, draft, await visible(draft.programLocationId), 200, {}, OPENED_ENDED);
    },

    async save(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, ENDED, true);
      if (!isDraftId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const form = readDraftForm(body);
        const profile = await visible(draft.programLocationId);
        const locked = (found) => lockedPage(who, found, profile, 409, {
          unsaved: form.values,
          notice: { kind: "error", message: found.status === "SUBMITTED"
            ? "Your question was already entered into DOC review, so your changes were not saved."
            : "This question was approved, so your changes were not saved. Choose Make changes if you want to edit it." },
        }, ENDED);
        if (draft.status !== "DRAFT") return locked(draft);
        if (!profile) {
          return readOnlyPage(who, draft, 409, { unsaved: form.values, notice: { kind: "error", message: "This program isn't available right now, so your changes were not saved. Your saved draft is shown below." } }, ENDED);
        }
        // A form shown again (to fix an error or to verify it) keeps the revision it was made from, so a retry still
        // detects a newer save from another page and shows the conflict before anything is replaced. A form with no
        // usable revision is shown beside the saved draft, so its next save replaces only what the participant has seen.
        const revision = readRevision(body?.revision);
        const again = revision === null ? { conflict: draft } : { formRevision: revision };
        if (!sameSecret(text(body?.csrf), actionToken(`inquiry:save:${draftId}`, who.token))) {
          return editPage(who, draft, profile, 403, { values: form.values, ...again, notice: { kind: "error", message: "This form could not be verified, so your changes were not saved. Check them and choose Save draft again." } }, ENDED);
        }
        if (!form.clean || revision === null) {
          return editPage(who, draft, profile, 400, { values: form.values, ...again, errors: form.clean ? [{ field: "question", message: "This form was out of date. Your saved draft is shown above. Check your changes and choose Save draft again." }] : form.errors }, ENDED);
        }
        const outcome = await store.saveDraft({
          tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, revision, ...form.clean, clock,
        });
        if (outcome.status === "session") return sessionEnded();
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: ENDED, notice: { kind: "error", message: "That draft was discarded, so your changes were not saved." } };
        if (outcome.status === "locked") return locked(await reread(who, draftId, outcome.draft));
        if (outcome.status === "unavailable") {
          return readOnlyPage(who, outcome.draft, 409, { unsaved: form.values, notice: { kind: "error", message: "This program isn't available right now, so your changes were not saved. Your saved draft is shown below." } }, ENDED);
        }
        if (outcome.status === "stale") {
          return editPage(who, outcome.draft, profile, 409, {
            values: form.values, conflict: outcome.draft,
            notice: { kind: "error", message: "This draft was changed on another page, so your changes were not saved. The saved draft is shown below. Choose Save draft to replace it with the text in the form." },
          }, ENDED);
        }
        if (outcome.status === "unchanged") return editPage(who, outcome.draft, profile, 200, { notice: { kind: "info", message: "There were no changes to save. Your draft is saved." } }, ALREADY_ENDED);
        return editPage(who, outcome.draft, profile, 200, { notice: { kind: "success", message: SAVED } }, SAVED_ENDED);
      } catch (error) {
        return failed(error, "save");
      }
    },

    // The final review page. Open for an editable draft whose program is shown, or for an approved question whose
    // approval window passed (to approve it again). Any other question goes to its own page.
    async reviewForm(req, draftId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isDraftId(draftId)) return notFound();
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      const stage = questionStage(draft, auth.now());
      if (stage === "approved" || inReview(stage)) return toQuestion(draft.id);
      const profile = await visible(draft.programLocationId);
      if (!profile) return toQuestion(draft.id);
      return reviewPage(who, draft, profile, 200, {}, OPENED_ENDED);
    },

    // Explicit approval of the exact version the final review page showed (its revision), with the confirmation box.
    async approve(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, APPROVE_ENDED, true);
      if (!isDraftId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        if (!profile) {
          return questionPage(who, draft, null, 409, { notice: { kind: "error", message: "This program isn't available right now, so your question was not approved." } }, APPROVE_ENDED);
        }
        const refused = (status, message, extra = {}) => reviewPage(who, draft, profile, status, { notice: { kind: "error", message }, ...extra }, APPROVE_ENDED);
        if (!sameSecret(text(body?.csrf), actionToken(`inquiry:approve:${draftId}`, who.token))) {
          return refused(403, "This form could not be verified, so your question was not approved. Check it and try again.");
        }
        const revision = readRevision(body?.revision);
        if (revision === null) return refused(400, "This page was out of date, so your question was not approved. Check the question below and try again.");
        if (text(body?.confirm) !== "yes") {
          return reviewPage(who, draft, profile, 400, { errors: [{ field: "confirm", message: "Check the box to confirm you reviewed this program, topic and question." }] }, APPROVE_ENDED);
        }
        const outcome = await store.approve({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, revision, clock });
        if (outcome.status === "session") return sessionEnded(APPROVE_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: APPROVE_ENDED, notice: { kind: "error", message: "That draft was discarded, so it was not approved." } };
        const latest = await reread(who, draftId, outcome.draft);
        if (outcome.status === "approved") {
          return lockedPage(who, latest, profile, 200, { notice: { kind: "success", message: "Approved — awaiting staff submission. Nothing has been sent yet." } }, APPROVED_ENDED);
        }
        if (outcome.status === "already") {
          return lockedPage(who, latest, profile, 200, { notice: { kind: "info", message: "This question is already approved. Nothing has been sent yet." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "submitted") {
          return lockedPage(who, latest, profile, 409, { notice: { kind: "info", message: "Your question was already entered into DOC review." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "stale") {
          return questionPage(who, latest, profile, 409, { notice: { kind: "error", message: "Your question changed on another page, so it was not approved. Check the saved question below, then review and approve it again." } }, APPROVE_ENDED);
        }
        if (outcome.status === "unavailable") {
          return questionPage(who, latest, null, 409, { notice: { kind: "error", message: "This program isn't available right now, so your question was not approved." } }, APPROVE_ENDED);
        }
        // "program" or "permission": approval needs what a new question needs.
        return reviewPage(who, latest, profile, 403, { notice: { kind: "error", message: `${startReason(outcome)} Your question was not approved.` } }, APPROVE_ENDED);
      } catch (error) {
        return failed(error, "approval");
      }
    },

    // Make changes: revoke an unused approval (or clear an expired one) and edit the same text as a draft.
    async makeChanges(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, CHANGES_ENDED, true);
      if (!isDraftId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        const consentId = text(body?.consent);
        if (!consentId || !isDraftId(consentId) || !sameSecret(text(body?.csrf), actionToken(changesAction(draftId, consentId), who.token))) {
          return questionPage(who, draft, profile, 403, { notice: { kind: "error", message: "This request could not be verified, so nothing was changed. Try again." } }, UNCHANGED_ENDED);
        }
        const outcome = await store.makeChanges({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, consentId, clock });
        if (outcome.status === "session") return sessionEnded(CHANGES_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: CHANGES_ENDED, notice: { kind: "error", message: "That question is no longer in your workspace." } };
        const latest = await reread(who, draftId, outcome.draft);
        if (outcome.status === "submitted") {
          return lockedPage(who, latest, profile, 409, { notice: { kind: "error", message: "An authorized COIII already entered your question into DOC review, so it can't be changed here. Nothing has been sent to the program." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "stale") {
          // This page showed an earlier approval. The current one is kept and shown; nothing was changed.
          return questionPage(who, latest, profile, 409, { notice: { kind: "error", message: "This question was approved again on another page, so nothing was changed. Your current approval is shown below." } }, UNCHANGED_ENDED);
        }
        if (outcome.status === "editable") {
          return questionPage(who, latest, profile, 200, { notice: { kind: "info", message: "This question is already a draft you can edit." } }, UNCHANGED_ENDED);
        }
        const message = outcome.revoked
          ? "Your approval was withdrawn. Nothing was sent. Edit your question, then review and approve it again."
          : "Your expired approval was cleared. Nothing was sent. Edit your question, then review and approve it again.";
        return questionPage(who, latest, profile, 200, { notice: { kind: "success", message } }, REOPENED_ENDED);
      } catch (error) {
        return failed(error, "change");
      }
    },

    // Withdraw a question that is in DOC review or approved for delivery and has not been delivered. Withdrawal after
    // delivery is not available here. Delivery and withdrawal lock the same rows, so exactly one of them wins a race.
    async withdraw(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, WITHDRAW_ENDED, true);
      if (!isDraftId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return notFound();
        const profile = await visible(draft.programLocationId);
        const inboxId = text(body?.inboxId);
        if ((inboxId && body?.confirm !== "yes") || !sameSecret(text(body?.csrf), actionToken(withdrawAction(draftId) + (inboxId ? ":" + inboxId : ""), who.token))) {
          return questionPage(who, draft, profile, 403, { notice: { kind: "error", message: "This request could not be verified, so nothing was withdrawn. Try again." } }, WITHDRAW_ENDED);
        }
        const outcome = await store.withdraw({ inboxId, tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, clock });
        if (outcome.status === "session") return sessionEnded(WITHDRAW_ENDED);
        if (outcome.status === "missing") return { kind: "workspace", status: 409, endedMessage: WITHDRAW_ENDED, notice: { kind: "error", message: "That question is no longer in your workspace." } };
        const latest = await reread(who, draftId, outcome.draft ?? draft);
        const page = (code, kind, message) => questionPage(who, latest, profile, code, { notice: { kind, message } }, WITHDRAW_ENDED);
        if (outcome.status === "requested") return page(200, "success", "Withdrawal requested. DOC will review the notice for the program.");
        if (outcome.status === "withdrawn") return page(200, "success", `You withdrew this question on ${dateTime(outcome.withdrawnAt)}. It was not delivered to the program, and it won't be.`);
        if (outcome.status === "already") return page(200, "info", `You already withdrew this question on ${dateTime(outcome.withdrawnAt)}. It was not delivered.`);
        if (outcome.status === "delivered") return page(409, "error", `This question was delivered to the program on ${dateTime(outcome.deliveredAt)}, so you must confirm a separate withdrawal request below.`);
        if (outcome.status === "decided") return page(409, "error", "DOC review already returned or didn't approve this question, so there is nothing to withdraw. Nothing was sent to the program.");
        return page(409, "error", "This question hasn't been entered into DOC review. To change it, use Make changes.");
      } catch (error) {
        return failed(error, "withdrawal");
      }
    },

    async discardForm(req, draftId) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who);
      if (!isDraftId(draftId)) return notFound();
      const draft = await store.getDraft(who.accountId, draftId);
      if (!draft) return notFound();
      if (draft.status !== "DRAFT") return toQuestion(draft.id);
      const profile = await visible(draft.programLocationId);
      return view(who, 200, "participant/question-discard", {
        pageTitle: "Discard question draft", draft, program: profile ? programOf(profile) : null,
        csrf: actionToken(`inquiry:discard:${draft.id}`, who.token), backUrl: `/participant/questions/${draft.id}`,
      }, OPENED_ENDED);
    },

    async discard(req, draftId, body) {
      const who = await current(req);
      if (!who || who.ended) return signedOut(who, "Your session ended, so the draft was not discarded. Sign in again to continue.", true);
      if (!isDraftId(draftId)) return notFound();
      try {
        const draft = await store.getDraft(who.accountId, draftId);
        if (!draft) return { kind: "workspace", status: 200, notice: { kind: "info", message: "That draft is no longer in your workspace." } };
        const profile = await visible(draft.programLocationId);
        const locked = async (found) => lockedPage(who, await reread(who, draftId, found), profile, 409, { notice: { kind: "error", message: found.status === "SUBMITTED"
          ? "Your question was already entered into DOC review, so it was not discarded."
          : "This question is approved, so it was not discarded. Choose Make changes first if you no longer want it." } }, DISCARD_ENDED);
        if (draft.status !== "DRAFT") return locked(draft);
        const again = async (status, message) => view(who, status, "participant/question-discard", {
          pageTitle: "Discard question draft", draft: (await store.getDraft(who.accountId, draftId)) ?? draft, program: profile ? programOf(profile) : null,
          csrf: actionToken(`inquiry:discard:${draft.id}`, who.token), backUrl: `/participant/questions/${draft.id}`, notice: { kind: "error", message },
        }, DISCARD_ENDED);
        if (!sameSecret(text(body?.csrf), actionToken(`inquiry:discard:${draftId}`, who.token)) || text(body?.confirm) !== "discard") {
          return again(403, "This request could not be verified, so the draft was not discarded. Try again.");
        }
        const revision = readRevision(body?.revision);
        if (revision === null) return again(400, "This page is out of date, so the draft was not discarded. Check the draft below and try again.");
        const outcome = await store.discardDraft({ tokenHash: tokenDigest(who.token), accountId: who.accountId, draftId, revision, clock });
        if (outcome.status === "session") return signedOut({ ended: true }, "Your session ended, so the draft was not discarded. Sign in again to continue.");
        if (outcome.status === "missing") return { kind: "workspace", status: 200, notice: { kind: "info", message: "That draft is no longer in your workspace." } };
        if (outcome.status === "locked") return locked(outcome.draft);
        if (outcome.status === "stale") return again(409, "This draft was changed on another page, so it was not discarded. Check the saved draft below before you discard it.");
        return { kind: "workspace", status: 200, endedMessage: DISCARDED_ENDED, notice: { kind: "success", message: "Draft discarded. It is no longer in your workspace." } };
      } catch (error) {
        return failed(error, "discard");
      }
    },
  };
}

// Stand-in when inquiry drafts are not composed (the in-memory demo, or no participant access): no question controls.
export const NO_INQUIRY_DRAFTS = Object.freeze({
  enabled: false,
  forProfile: async () => null,
  workspace: async () => [],
});
