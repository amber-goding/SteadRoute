import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../provider/workspaces.js";
import { BASES, DRAFT_FIELDS, FORM_FIELDS, GROUP_LABELS, LIMITS, PERIODS, REENTRY_GROUP, STATES, describeStrings, echoStrings, typedDifferences } from "../provider/listing-draft.js";
import { CHECK_LABELS, CONDITIONS_LIMIT, CONFIRMATION_BASIS_LABELS, EVIDENCE_LIMITS, EVIDENCE_TYPES, REENTRY_LABELS, REQUIRED_CHECKS, WHOLE_CHECK, echoEvidence, evidenceFieldName } from "../provider/listing-review.js";
import { CHOICE, CONDITIONS, KEEP, REENTRY_CHOICES, REENTRY_ERROR_ORDER, describeReentryStrings, echoReentry, reentryDiffers, supportName } from "../provider/listing-reentry.js";
import {
  NOTE_LIMIT, WAIT_CHOICES, WAIT_CHOICE_LABELS, WAIT_DEFS, WAIT_ERROR_ORDER, choiceName, daysName, describeWaitStrings, echoWaits, noteName, supportName as waitSupportName, waitDiffers,
} from "../provider/listing-waits.js";
import { LIFECYCLE_LIMITS } from "../provider/listing-lifecycle.js";
import { CATEGORIES, SETUP_LIMITS, echoSetup } from "../provider/program-setup.js";
import { professionalCookiesFor, professionalSessionView } from "./professional.js";
import { addFormRoutes } from "./provider-forms.js";

// Six fields at most (token, reason, confirmation, version) plus room for a spoofed field, which is ignored.
const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 6 });
// A listing draft form: the token, the draft ID and revision, the conflict confirmation, twelve fields, the six fields of
// the reentry section and the seven fields of each of the four waiting-period sections, with room for a spoofed field
// (ignored). The overview alone can reach 2,000 characters.
const draftForm = express.urlencoded({ extended: false, limit: "60kb", parameterLimit: 80 });
// Submitting for review: the token, draft ID and revision, the attestation, one optional whole-listing confirmation,
// and four evidence fields for each of the five editable groups, with room for a spoofed field (ignored).
const submitForm = express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 32 });
// A publication decision: the token, submission and revision, six required checks, one optional whole-listing check.
const decisionForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 16 });
// Withdrawing from review or discarding a draft: the token, draft ID, submission ID, revision, a reason of up to 500
// characters and the confirmation, with room for a spoofed field (ignored).
const lifecycleForm = express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 10 });
// Recording a program: the token, name, category, city, ZIP code and the confirmation, with room for a spoofed field (ignored).
const programForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 8 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/Phoenix" });
const formatTime = (value) => (value ? `${when.format(value)} MST` : "");
const formatDay = (value) => (value ? day.format(value) : "");
// What participants see while a draft is open: the published version, or nothing at all for a location's first listing.
const participantsSee = (first) => (first ? "participants can't find this location until a designated reviewer publishes it" : "participants still see the published version");

// Provider workspaces: the local fictional enrollment demo, behind the same approved workstation gate as the staff
// workspaces, and the hosted web address, with authenticator sessions only. Scope comes only from the signed-in account's current,
// verified provider assignments: the URL names a candidate and the service re-checks it, and form fields
// never name a program, organization or role.
export function providerRouter(auth, workspaces, config) {
  const router = Router();
  const { session: cookie } = professionalCookiesFor(config, auth);
  const sessionToken = (req) => readCookie(req, cookie);
  const notAvailable = () => new StaffProblem("denied", "This workspace isn't available.");

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.locals.formatTime = formatTime;
    res.locals.formatDay = formatDay;
    next();
  });

  async function render(req, res, view, load, extra = {}) {
    const token = sessionToken(req);
    const data = await load(token);
    const session = await auth.readSession(token);
    if (!session) throw new StaffProblem("session", "Your session ended.");
    return res.status(extra.status ?? 200).render(view, {
      ...data, ...professionalSessionView(session, token), ...extra,
      formToken: (action, id) => actionToken(`provider-${action}-${id}`, token),
    });
  }

  // One authorized program goes straight to it; several offer only the authorized choices.
  router.get("/", async (req, res) => {
    const destinations = await workspaces.destinations(sessionToken(req));
    const setup = destinations.organizations.length > 0;
    if (destinations.programs.length === 1 && !destinations.restorations && !setup) return res.redirect(303, `/provider/programs/${destinations.programs[0].id}`);
    if (!destinations.programs.length && destinations.restorations && !setup) return res.redirect(303, "/provider/restorations");
    if (!destinations.programs.length && !setup) throw notAvailable();
    return render(req, res, "provider/choose", async () => ({ pageTitle: "Choose a program", ...destinations }));
  });

  const programPage = (view, method, title) => (req, res, extra) => render(req, res, view, async (token) => ({
    channelToken: (id, revision) => actionToken(`provider-channels-${id}-${revision}`, token), pageTitle: title, programId: req.params.programId, ...await workspaces[method](token, req.params.programId),
  }), extra);
  const overview = programPage("provider/overview", "overview", "Program workspace");
  const listing = programPage("provider/listing", "listing", "Listing responsibilities");
  const intake = programPage("provider/intake", "intake", "Intake responsibilities");
  const colleagues = programPage("provider/colleagues", "colleagues", "Colleague access");
  router.post("/programs/:programId/channels/:id", express.urlencoded({ extended: false, limit: "12kb", parameterLimit: 5 }), async (req, res) => {
    const token = sessionToken(req);
    const id = req.params.id;
    if (!token || !sameSecret(req.body?.csrf, actionToken(`provider-channels-${id}-${req.body?.revision}`, token))) throw notAvailable();
    try {
      await workspaces.saveChannels({ token, id, programId: req.params.programId, body: req.body });
      return overview(req, res, { notice: "Submission settings saved. Individual permissions have not changed." });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return overview(req, res, { status: 409, notice: error.message });
    }
  });
  router.get("/programs/:programId", (req, res) => overview(req, res));
  router.get("/programs/:programId/listing", (req, res) => listing(req, res));
  router.get("/programs/:programId/intake", (req, res) => intake(req, res));
  router.get("/programs/:programId/colleagues", (req, res) => colleagues(req, res));

  // The intake inbox (wireframe 13): applications and questions delivered to this program. Intake access for the program
  // is rechecked by the service on every read and action. Opening an item logs the access; acknowledging records receipt.
  const inbox = programPage("provider/inbox", "inbox", "Intake inbox");
  router.get("/programs/:programId/inbox", (req, res) => inbox(req, res));
  const deliveredPage = (req, res, extra = {}) => render(req, res, "provider/inbox-item", async (token) => ({
    pageTitle: "Delivered item", programId: req.params.programId, ...await workspaces.inboxItem(token, req.params.programId, req.params.itemId),
    csrfFor: (id) => actionToken(`provider-acknowledge-${id}`, token),
    noticeToken: (id, stamp) => actionToken(`provider-withdrawal-${id}-${stamp}`, token),
    replyToken: (id, seq) => actionToken(`provider-reply-${id}-${seq}`, token),
  }), extra);
  router.get("/programs/:programId/inbox/:itemId", (req, res) => deliveredPage(req, res));
  router.post("/programs/:programId/inbox/:itemId/reply", express.urlencoded({ extended: false, limit: "40kb", parameterLimit: 10 }), async (req, res) => {
    const token = sessionToken(req);
    const { programId, itemId } = req.params;
    if (!token || !sameSecret(req.body?.csrf, actionToken(`provider-reply-${itemId}-${req.body?.sequence}`, token))) throw notAvailable();
    try {
      await workspaces.submitReply({ token, programId, itemId, reply: req.body });
      return res.redirect(303, `/provider/programs/${programId}/inbox/${itemId}#responses`);
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return deliveredPage(req, res, { status: 409, replyError: error.message, typedReply: typeof req.body.body === "string" ? req.body.body : "" });
    }
  });
  router.post("/programs/:programId/inbox/:itemId/withdrawal", form, async (req, res) => {
    const token = sessionToken(req);
    const { programId, itemId } = req.params;
    const stamp = req.body?.stamp;
    if (!token || typeof stamp !== "string" || !sameSecret(req.body?.csrf, actionToken(`provider-withdrawal-${itemId}-${stamp}`, token))) throw notAvailable();
    await workspaces.acknowledgeReceipt({ token, programId, itemId, withdrawalStamp: stamp });
    return res.redirect(303, `/provider/programs/${programId}/inbox/${itemId}`);
  });
  router.post("/programs/:programId/inbox/:itemId/acknowledge", form, async (req, res) => {
    const token = sessionToken(req);
    const { programId, itemId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`provider-acknowledge-${itemId}`, token))) throw notAvailable();
    try {
      const result = await workspaces.acknowledgeReceipt({ token, programId, itemId });
      const what = result.kind === "INQUIRY" ? "question" : "application";
      return await inbox(req, res, {
        notice: result.status === "already"
          ? `Receipt of ${result.applicant}'s ${what} was already acknowledged by ${result.by} at ${formatTime(result.acknowledgedAt)}. Nothing changed.`
          : `Receipt of ${result.applicant}'s ${what} acknowledged at ${formatTime(result.acknowledgedAt)}. This records that the program received it. It is not a reply, an admission decision or an offer.`,
      });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return inbox(req, res, { status: 409, notice: error.message });
    }
  });

  // Recording a new program and its Arizona location: an organization-wide provider manager only, rechecked by the
  // service on the page and again inside the transaction that writes. Nothing is published and no channel is turned on.
  const programSetupView = (req, res, extra = {}) => render(req, res, "provider/program-new", async (token) => ({
    pageTitle: "Add a program", organizationId: req.params.organizationId, ...await workspaces.programSetup(token, req.params.organizationId),
    categories: CATEGORIES, limits: SETUP_LIMITS, typed: extra.typed ?? { name: "", category: "", city: "", postalCode: "", confirm: false },
  }), extra);
  router.get("/organizations/:organizationId/programs/new", (req, res) => programSetupView(req, res));
  router.post("/organizations/:organizationId/programs/new", programForm, async (req, res) => {
    const token = sessionToken(req);
    const { organizationId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`provider-program-new-${organizationId}`, token))) throw notAvailable();
    let result;
    try {
      result = await workspaces.recordProgram({ token, organizationId, body: req.body });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      return programSetupView(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error, typed: echoSetup(req.body) });
    }
    return render(req, res, "provider/overview", async (current) => ({
      channelToken: (id, revision) => actionToken(`provider-channels-${id}-${revision}`, current), pageTitle: "Program workspace", programId: result.programId, ...await workspaces.overview(current, result.programId),
    }), {
      notice: `${result.name} in ${result.city}, AZ is recorded for ${result.organization}. It is not published: participants can't find it until a listing editor drafts its first listing and a designated reviewer publishes it. Inquiries and applications are off.${result.distance ? ` Distance searches will use ${result.distance}.` : " No stored reference point matches this place, so its distance stays unknown and it won't match a distance search."}`,
    });
  });

  // Listing drafts: one open draft per program-location, edited by listing editors only. The URL names a
  // candidate program and location; the service re-checks authority on every read and every save.
  const draftView = (req, res, extra = {}) => render(req, res, "provider/draft", async (token) => {
    const { programId, locationId } = req.params;
    const data = await workspaces.draft(token, programId, locationId);
    const typed = extra.typed ?? null;
    const differs = typed && data.values ? typedDifferences(data.values, typed) : [];
    const reentryDiffered = typed && data.values && reentryDiffers(data.values, typed);
    const waitsDiffered = typed && data.values ? WAIT_DEFS.filter((def) => waitDiffers(def, data.values, typed)) : [];
    return {
      pageTitle: "Listing draft", programId, locationId, ...data, typed,
      // The comparison appears after a stale save, and again if the confirmation to replace it was left unticked. The
      // reentry proposal is compared like any other group.
      conflicts: extra.problem?.kind === "changed" || extra.resolving ? [
        ...differs.map((key) => ({ key, label: DRAFT_FIELDS[key], saved: describeStrings(key, data.values), yours: describeStrings(key, typed) })),
        ...(reentryDiffered ? [{ key: REENTRY_GROUP, label: GROUP_LABELS[REENTRY_GROUP], saved: describeReentryStrings(data.values), yours: describeReentryStrings(typed) }] : []),
        ...waitsDiffered.map((def) => ({ key: def.group, label: GROUP_LABELS[def.group], saved: describeWaitStrings(def, data.values), yours: describeWaitStrings(def, typed) })),
      ] : [],
      options: { STATES, PERIODS, BASES, LIMITS, FORM_FIELDS },
      reentryOptions: {
        CHOICE, CONDITIONS, KEEP, CHOICES: REENTRY_CHOICES, LABELS: REENTRY_LABELS, CONDITIONS_LIMIT, ERROR_ORDER: REENTRY_ERROR_ORDER,
        support: { type: supportName("type"), title: supportName("title"), url: supportName("url"), date: supportName("date") },
      },
      waitOptions: {
        NOTE_LIMIT, CHOICES: WAIT_CHOICES, LABELS: WAIT_CHOICE_LABELS, KEEP, ERROR_ORDER: WAIT_ERROR_ORDER, DEFS: WAIT_DEFS,
        names: Object.fromEntries(WAIT_DEFS.map((def) => [def.group, {
          choice: choiceName(def.group), days: daysName(def.group), note: noteName(def.group),
          support: { type: waitSupportName(def.group, "type"), title: waitSupportName(def.group, "title"), url: waitSupportName(def.group, "url"), date: waitSupportName(def.group, "date") },
        }])),
      },
      evidenceTyped: extra.evidenceTyped ?? {}, submitTyped: extra.submitTyped ?? {},
      submit: { EVIDENCE_TYPES, EVIDENCE_LIMITS, evidenceFieldName, basisLabels: CONFIRMATION_BASIS_LABELS },
    };
  }, extra);
  router.get("/programs/:programId/listing/:locationId/draft", (req, res) => draftView(req, res));

  // What was typed in the draft form, for redisplay. A form with no reentry section echoes none: the proposal is left alone.
  // The same holds for each waiting-period section.
  const typedFrom = (body) => ({ ...echoStrings(body), ...(typeof body?.[CHOICE] === "string" ? echoReentry(body) : {}), ...echoWaits(body) });

  // Starting and saving need a live session and a form token bound to that session, the action and the location.
  async function draftAction(req, res, action, perform, notice, echo = () => ({})) {
    const token = sessionToken(req);
    const { locationId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`provider-${action}-${locationId}`, token))) throw notAvailable();
    try {
      const result = await perform(token);
      return await draftView(req, res, { notice: notice(result) });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      return draftView(req, res, {
        status: error.kind === "invalid" ? 400 : 409, problem: error, typed: action === "draft-save" ? typedFrom(req.body) : null, resolving: req.body?.resolving === "1",
        ...echo(req.body, error),
      });
    }
  }
  router.post("/programs/:programId/listing/:locationId/draft/start", form, (req, res) => draftAction(req, res, "draft-start",
    (token) => workspaces.startDraft({ token, programId: req.params.programId, locationId: req.params.locationId, kind: req.body.kind === "first" ? "first" : "revision" }),
    (result) => (result.first
      ? `First listing started as draft ${result.number}. It is not published, and participants can't find this location until a designated reviewer publishes it.`
      : `Draft ${result.number} started from the published listing. Participants still see the published version.`)));
  router.post("/programs/:programId/listing/:locationId/draft/save", draftForm, (req, res) => draftAction(req, res, "draft-save",
    (token) => workspaces.saveDraft({
      token, programId: req.params.programId, locationId: req.params.locationId,
      draftId: typeof req.body.draftId === "string" ? req.body.draftId : "",
      revision: typeof req.body.revision === "string" ? req.body.revision : "", body: req.body, resolving: req.body.resolving === "1",
    }),
    (result) => (result.unchanged ? "Nothing was saved because nothing changed."
      : `Draft saved. Changed: ${result.groups.join(", ")}. It is not published, and ${participantsSee(result.first)}.${result.groups.includes(GROUP_LABELS[REENTRY_GROUP]) ? " A reentry acceptance value you save is a proposal. It is not confirmed until a designated reviewer who did not propose it confirms it." : ""}${WAIT_DEFS.some((def) => result.groups.includes(GROUP_LABELS[def.group])) ? " A waiting period you save is a proposal. It is not confirmed until a designated reviewer who did not propose it confirms it." : ""}`)));

  router.post("/programs/:programId/listing/:locationId/draft/submit", submitForm, (req, res) => draftAction(req, res, "draft-submit",
    (token) => workspaces.submitDraft({
      token, programId: req.params.programId, locationId: req.params.locationId,
      draftId: typeof req.body.draftId === "string" ? req.body.draftId : "", revision: typeof req.body.revision === "string" ? req.body.revision : "", body: req.body,
    }),
    (result) => (result.first
      ? `First listing (draft ${result.number}) submitted for review with your whole-listing confirmation. Includes: ${result.groups.join(", ")}. It is locked while it is reviewed, and participants can't find it until it is published.`
      : `Draft ${result.number} submitted for review. Changed: ${result.groups.join(", ")}. It is locked while it is reviewed, and participants still see the published version.`),
    // A whole-listing confirmation refused because the snapshot changed comes back unticked: it must be made again on what is shown.
    (body, error) => ({ evidenceTyped: echoEvidence(body), submitTyped: { attest: body?.attest === "yes", whole: body?.whole === "yes" && !error?.fields?.whole } })));

  // Withdrawing a submission from review and discarding a draft: a listing editor's two explicit, confirmed actions.
  // The GET pages only describe and ask for confirmation (and offer Cancel back to the draft); the POST rechecks
  // authority, the exact draft, submission and revision, and the state inside the writing transaction.
  const lifecycleView = (req, res, action, extra = {}) => render(req, res, "provider/draft-lifecycle", async (token) => {
    const { programId, locationId } = req.params;
    return {
      pageTitle: action === "withdraw" ? "Withdraw from review" : "Discard draft", programId, locationId, action, limits: LIFECYCLE_LIMITS,
      typed: extra.typed ?? { reason: "", confirm: false }, ...await workspaces.draft(token, programId, locationId),
    };
  }, extra);
  router.get("/programs/:programId/listing/:locationId/draft/withdraw", (req, res) => lifecycleView(req, res, "withdraw"));
  router.get("/programs/:programId/listing/:locationId/draft/discard", (req, res) => lifecycleView(req, res, "discard"));

  async function lifecycleAction(req, res, action, perform, notice) {
    const token = sessionToken(req);
    const { locationId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`provider-draft-${action}-${locationId}`, token))) throw notAvailable();
    try {
      const result = await perform(token);
      return await draftView(req, res, { notice: notice(result) });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      // A missing reason or confirmation keeps the person on the confirmation page with their entries. A stale
      // draft, submission or revision shows the draft page as it is now, so the state to act on is visible.
      if (error.kind === "invalid") {
        return lifecycleView(req, res, action, { status: 400, problem: error, typed: { reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 540) : "", confirm: req.body?.confirm === "yes" } });
      }
      return draftView(req, res, { status: 409, problem: error, problemHeading: action === "withdraw" ? "Nothing was withdrawn" : "Nothing was discarded" });
    }
  }
  const stringField = (value) => (typeof value === "string" ? value : "");
  router.post("/programs/:programId/listing/:locationId/draft/withdraw", lifecycleForm, (req, res) => lifecycleAction(req, res, "withdraw",
    (token) => workspaces.withdrawSubmission({
      token, programId: req.params.programId, locationId: req.params.locationId,
      draftId: stringField(req.body.draftId), submissionId: stringField(req.body.submissionId), revision: stringField(req.body.revision), body: req.body,
    }),
    (result) => `Draft ${result.number} was withdrawn from review. It is editable again at revision ${result.revision}. Nothing was published, and ${participantsSee(result.first)}. To send it for review again, submit it again.`));
  router.post("/programs/:programId/listing/:locationId/draft/discard", lifecycleForm, (req, res) => lifecycleAction(req, res, "discard",
    (token) => workspaces.discardDraft({
      token, programId: req.params.programId, locationId: req.params.locationId,
      draftId: stringField(req.body.draftId), revision: stringField(req.body.revision), body: req.body,
    }),
    (result) => (result.first
      ? `Draft ${result.number} was discarded. Nothing was published, and ${participantsSee(true)}. You can start a new, empty first listing for this location.`
      : `Draft ${result.number} was discarded. Nothing was published, and participants still see the published version. You can start a new draft from the current published version.`)));

  // Publication review: designated reviewers only, rechecked on every read and every decision.
  const reviews =(req, res, extra) => render(req, res, "provider/reviews", async (token) => ({ pageTitle: "Publication review", ...await workspaces.reviews(token) }), extra);
  router.get("/reviews", (req, res) => reviews(req, res));
  const reviewView = (req, res, extra = {}) => render(req, res, "provider/review", async (token) => ({
    pageTitle: "Review listing changes", versionId: req.params.versionId, ...await workspaces.review(token, req.params.versionId),
    typed: extra.typed ?? {}, requiredChecks: REQUIRED_CHECKS, checkLabels: CHECK_LABELS, wholeCheck: WHOLE_CHECK, basisLabels: CONFIRMATION_BASIS_LABELS, evidenceTypes: EVIDENCE_TYPES,
  }), extra);
  router.get("/reviews/:versionId", (req, res) => reviewView(req, res));

  async function reviewAction(req, res, action, perform, notice) {
    const token = sessionToken(req);
    const { versionId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`provider-${action}-${versionId}`, token))) throw notAvailable();
    try {
      const result = await perform(token);
      return await reviewView(req, res, { notice: notice(result) });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      const typed = { reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 540) : "", action, checks: Object.fromEntries([...REQUIRED_CHECKS, WHOLE_CHECK].map((key) => [key, req.body?.[`check_${key}`] === "yes" && !(key === WHOLE_CHECK && error.fields?.[WHOLE_CHECK])])) };
      return reviewView(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error, typed });
    }
  }
  const decision = (req) => ({
    versionId: req.params.versionId, submissionId: typeof req.body.submission === "string" ? req.body.submission : "",
    revision: typeof req.body.revision === "string" ? req.body.revision : "",
  });
  router.post("/reviews/:versionId/request-changes", form, (req, res) => reviewAction(req, res, "review-changes",
    (token) => workspaces.requestChanges({ token, ...decision(req), reason: req.body.reason }),
    (result) => `Changes requested for draft ${result.number}${result.first ? ", a first listing" : ""}. It is back with the listing editors, and ${participantsSee(result.first)}.`));
  router.post("/reviews/:versionId/publish", decisionForm, (req, res) => reviewAction(req, res, "review-publish",
    (token) => workspaces.publish({ token, ...decision(req), body: req.body }),
    (result) => `${result.first ? `Version ${result.number} is published for ${result.program}, its first listing. Participants can now find it in search and open its profile.` : `Version ${result.number} is published for ${result.program}, replacing version ${result.previous}.`} The freshness clock follows ${CONFIRMATION_BASIS_LABELS[result.basis]}. Participation and inquiry and application settings are unchanged.${result.reentry ? ` You confirmed the proposed reentry acceptance, and participants now read: ${result.reentry.statement}.` : ""}${result.waits?.length ? ` You confirmed the proposed waiting periods for ${result.waits.map((w) => w.label.toLowerCase()).join(", ")}, with the support shown, and the typed values now carry your name.` : ""}`));

  const restorations = (req, res, extra) => render(req, res, "provider/restorations", async (token) => ({
    pageTitle: "Restore provider access", ...await workspaces.restorations(token),
  }), extra);
  router.get("/restorations", (req, res) => restorations(req, res));

  const noticeFor = (result) => result.restored
    ? `Access restored for ${result.name} (${result.role}). Their other assignments are unchanged.`
    : `Access suspended for ${result.name} (${result.role}). Their other assignments are unchanged. Only a designated reviewer can restore it.`;

  // A change needs a live session, a form token bound to that session, the action and the exact assignment,
  // and then the service re-checks everything. A refused or changed request reports it and writes nothing.
  function mutation(action, perform, show) {
    return async (req, res) => {
      const token = sessionToken(req);
      const { assignmentId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`provider-${action}-${assignmentId}`, token))) throw notAvailable();
      try {
        const result = await perform({ token, assignmentId, req });
        return await show(req, res, { notice: noticeFor(result) });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        return show(req, res, {
          status: error.kind === "invalid" ? 400 : 409, problem: error,
          typed: { assignmentId, action, reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 500) : "" },
        });
      }
    };
  }
  router.post("/programs/:programId/colleagues/:assignmentId/suspend", form, mutation("suspend", ({ token, assignmentId, req }) =>
    workspaces.suspend({ token, programId: req.params.programId, assignmentId, reason: req.body.reason, version: req.body.version }), colleagues));
  router.post("/restorations/:assignmentId/restore", form, mutation("restore", ({ token, assignmentId, req }) =>
    workspaces.restore({ token, assignmentId, reason: req.body.reason, authorityConfirmed: req.body.authority === "yes", version: req.body.version }), restorations));

  // Application forms and their review (PRD section 11, AC12).
  addFormRoutes(router, { render, cookie, workspaces, notAvailable });

  router.use((error, req, res, next) => {
    if (!(error instanceof StaffProblem)) return next(error);
    if (error.kind === "session") {
      if (req.method === "GET") return res.redirect(303, "/professional");
      return res.status(401).render("staff/session-ended", { pageTitle: "Session ended" });
    }
    return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
  });
  return router;
}
