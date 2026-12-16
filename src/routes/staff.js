import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../staff/workspaces.js";
import { reasonText as deliveryReason } from "../delivery/rules.js";
import { professionalCookiesFor, professionalSessionView } from "./professional.js";

const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
// A review decision carries a reason of up to 1,000 characters, which may be percent-encoded multibyte text.
const decisionForm = express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 6 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const formatTime = (value) => (value ? `${when.format(value)} MST` : "");

// What happened to the delivery after DOC review approved an item, in the reviewer's words. Approval for delivery is not
// delivery: the notice names the real state (delivered, on hold with its reason, being retried, failed or withdrawn).
function deliveryNotice(attempt, what) {
  if (!attempt) return `Approval for delivery is not delivery: this ${what} has not been delivered yet.`;
  const reason = attempt.reason ? deliveryReason(attempt.reason, "staff") : "";
  switch (attempt.status) {
    case "delivered": return `It was delivered to the program's inbox at ${formatTime(attempt.deliveredAt)}. The program has not acknowledged it yet.`;
    case "held": return `Delivery is on hold: ${reason} SteadRoute tries again on its own and delivers it when this clears.`;
    case "failed": return `Delivery failed: ${reason} It has not been delivered. Use Request another delivery attempt on the queue.`;
    case "retry-scheduled": return "Delivery hit a problem and was not completed. SteadRoute will try again. It has not been delivered.";
    case "withdrawn": return "The participant withdrew it, so it was not delivered.";
    default: return `Approval for delivery is not delivery: this ${what} has not been delivered yet.`;
  }
}

// Facility-scoped COIII and supervisor workspaces: the local fictional enrollment demo and the hosted DOC address.
// app.js mounts this behind the approved-workstation gate (local) or the presenter-authorized workstation grant (hosted). Scope comes only from the signed-in account's current assignments:
// the URL names a candidate and the service re-checks it; form fields never name a facility or role.
export function staffRouter(auth, workspaces, config) {
  const router = Router();
  const { session: cookie } = professionalCookiesFor(config, auth);
  const sessionToken = (req) => readCookie(req, cookie);
  const notAvailable = () => new StaffProblem("denied", "This workspace isn't available.");

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.locals.formatTime = formatTime;
    next();
  });

  async function render(req, res, view, load, extra = {}) {
    const token = sessionToken(req);
    const data = await load(token);
    const session = await auth.readSession(token);
    if (!session) throw new StaffProblem("session", "Your session ended.");
    return res.status(extra.status ?? 200).render(view, {
      ...data, ...professionalSessionView(session, token), ...extra,
      formToken: (action, id) => actionToken(`staff-${action}-${id}`, token),
    });
  }

  async function choose(req, res, key, heading, base) {
    const destinations = await workspaces.destinations(sessionToken(req));
    const facilities = destinations[key];
    if (!facilities.length) throw notAvailable();
    if (facilities.length === 1) return res.redirect(303, `${base}/${facilities[0].id}`);
    return render(req, res, "staff/choose", async () => ({ pageTitle: heading, heading, facilities, base }));
  }

  router.get("/queue", (req, res) => choose(req, res, "queues", "Choose a facility queue", "/staff/queue"));
  const queuePage = (req, res, extra) => render(req, res, "staff/queue",
    async (token) => ({ taskToken: work => actionToken(`handoff-queue-${req.params.facilityId}-${work.kind}-${work.id}-${work.revision}`,token), pageTitle: "COIII facility queue", closureToken: id => actionToken(`staff-close-${req.params.facilityId}-${id}`, token), withdrawalToken: id => actionToken(`staff-withdrawal-${req.params.facilityId}-${id}`, token), ...await workspaces.queue(token, req.params.facilityId) }), extra);
  router.get("/queue/:facilityId", (req, res) => queuePage(req, res));
  const offerPath = "/queue/:facilityId/offers/:id";
  router.get(offerPath, (req, res) => render(req, res, "staff/offer", async token => ({
    pageTitle: "Housing offer", facilityId: req.params.facilityId,
    ...await workspaces.offerTask({ token, facilityId: req.params.facilityId, id: req.params.id }),
  })));
  const offerForm = express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 15 });
  for (const action of ["decide", "placement"]) {
    router.post(offerPath + "/" + action, offerForm, async (req, res) => {
      const token = sessionToken(req);
      const { facilityId, id } = req.params;
      if (!token || !sameSecret(req.body?.csrf, actionToken(`staff-offer-${action}-${facilityId}-${id}`, token))) throw notAvailable();
      try {
        const notice = await workspaces.offerTask({ token, facilityId, id, action, body: req.body });
        return queuePage(req, res, { notice });
      } catch (error) {
        if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
        return queuePage(req, res, { status: 409, notice: error.message });
      }
    });
  }
  router.post("/queue/:facilityId/withdrawals/:id", decisionForm, async (req, res) => {
    const { facilityId, id } = req.params;
    const token = sessionToken(req);
    const closing = req.body?.action === "close";
    if (!token || !sameSecret(req.body?.csrf, actionToken(`staff-${closing ? "close" : "withdrawal"}-${facilityId}-${id}`, token))) throw notAvailable();
    try {
      await workspaces.reviewWithdrawal({ token, facilityId, id, body: req.body });
      return queuePage(req, res, { notice: closing ? "Coordinated closure recorded. Any placement remains separate." : "Withdrawal notice delivered to the program. Coordinate closure separately." });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return queuePage(req, res, { status: 409, notice: error.message });
    }
  });
  const replyPath = "/queue/:facilityId/responses/:id";
  router.get(replyPath, async (req, res) => {
    const { facilityId, id } = req.params;
    try {
      return await render(req, res, "staff/provider-response", async token => ({
        pageTitle: "Review program response", facilityId,
        ...await workspaces.reviewReply({ token, facilityId, id }),
      }));
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return queuePage(req, res, { status: 409, notice: error.message });
    }
  });
  router.post(replyPath, decisionForm, async (req, res) => {
    const token = sessionToken(req);
    const { facilityId, id } = req.params;
    if (!token || !sameSecret(req.body?.csrf, actionToken(`staff-reply-${facilityId}-${id}`, token))) throw notAvailable();
    try {
      const result = await workspaces.reviewReply({ token, facilityId, id, decision: req.body ?? {} });
      return queuePage(req, res, { notice: result.outcome === "Approved" ? "Response delivered to the participant." : "Decision recorded. The participant did not receive this response." });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return queuePage(req, res, { status: 409, notice: error.message });
    }
  });

  // Submitting a participant-approved question into DOC review. The URL names a candidate facility and approval; the
  // service re-checks the COIII's coverage of the participant's current facility and every submission gate.
  const submissionPage = (req, res, extra) => render(req, res, "staff/inquiry-submit", async (token) => ({
    pageTitle: "Submit a question for DOC review", queuePath: `/staff/queue/${req.params.facilityId}`,
    ...await workspaces.submissionPage(token, req.params.facilityId, req.params.consentId),
  }), extra);
  router.get("/queue/:facilityId/questions/:consentId", (req, res) => submissionPage(req, res));
  router.post("/queue/:facilityId/questions/:consentId/submit", form, async (req, res) => {
    const token = sessionToken(req);
    const { facilityId, consentId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`staff-submit-question-${consentId}`, token))) throw notAvailable();
    try {
      const result = await workspaces.submit({ token, facilityId, consentId });
      return await queuePage(req, res, {
        notice: `Submitted ${result.name}'s question for DOC review at ${formatTime(result.submittedAt)}. The review clock started then, and review is due by ${formatTime(result.reviewDueAt)}. Nothing has been sent to the program.`,
      });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return submissionPage(req, res, { status: 409, problem: error });
    }
  });

  // Submitting a participant-approved application into DOC review: the same checks as a question, plus the exact form
  // version and content digest. The URL names a candidate facility and approval; the service re-checks everything.
  const applicationSubmissionPage = (req, res, extra) => render(req, res, "staff/application-submit", async (token) => ({
    pageTitle: "Submit an application for DOC review", queuePath: `/staff/queue/${req.params.facilityId}`,
    ...await workspaces.applicationSubmissionPage(token, req.params.facilityId, req.params.consentId),
  }), extra);
  router.get("/queue/:facilityId/applications/:consentId", (req, res) => applicationSubmissionPage(req, res));
  router.post("/queue/:facilityId/applications/:consentId/submit", form, async (req, res) => {
    const token = sessionToken(req);
    const { facilityId, consentId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`staff-submit-application-${consentId}`, token))) throw notAvailable();
    try {
      const result = await workspaces.submitApplication({ token, facilityId, consentId });
      return await queuePage(req, res, {
        notice: `Submitted ${result.name}'s application for DOC review at ${formatTime(result.submittedAt)}. The review clock started then, and review is due by ${formatTime(result.reviewDueAt)}. Nothing has been sent to the program.`,
      });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return applicationSubmissionPage(req, res, { status: 409, problem: error });
    }
  });

  // DOC review of a question already in the facility queue. The URL names a candidate facility and review item; the
  // service re-checks review authority at the participant's current facility, the independence policy and the item.
  const reviewPage = (req, res, extra) => render(req, res, "staff/inquiry-review", async (token) => ({
    pageTitle: "Review a participant question", queuePath: `/staff/queue/${req.params.facilityId}`,
    ...await workspaces.reviewPage(token, req.params.facilityId, req.params.itemId),
  }), extra);
  router.get("/queue/:facilityId/reviews/:itemId", (req, res) => reviewPage(req, res));
  router.post("/queue/:facilityId/reviews/:itemId/decide", decisionForm, async (req, res) => {
    const token = sessionToken(req);
    const { facilityId, itemId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`staff-decide-review-${itemId}`, token))) throw notAvailable();
    const typed = {
      outcome: typeof req.body.outcome === "string" ? req.body.outcome.slice(0, 20) : "",
      reason: typeof req.body.reason === "string" ? req.body.reason.replace(/\r\n?/g, "\n").slice(0, 1200) : "",
      confirm: req.body.confirm === "yes",
    };
    try {
      const result = await workspaces.decide({ token, facilityId, itemId, outcome: req.body.outcome, reason: req.body.reason, confirmed: req.body.confirm === "yes" });
      return await queuePage(req, res, {
        notice: `Decision recorded for ${result.name}'s question: ${result.label}, at ${formatTime(result.decidedAt)}. The participant can see the outcome and your reason. ${result.outcome === "APPROVED_FOR_DELIVERY" ? deliveryNotice(result.delivery, "question") : "Nothing has been sent to the program."}`,
      });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      return reviewPage(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error, typed });
    }
  });

  // DOC review of an application already in the facility queue. The URL names a candidate facility and review item; the
  // service re-checks application review authority at the participant's current facility, the facility's application
  // independence policy and the item. Opening the page logs the access before any content is read.
  const applicationReviewPage = (req, res, extra) => render(req, res, "staff/application-review", async (token) => ({
    pageTitle: "Review a participant application", queuePath: `/staff/queue/${req.params.facilityId}`,
    ...await workspaces.applicationReviewPage(token, req.params.facilityId, req.params.itemId),
  }), extra);
  router.get("/queue/:facilityId/application-reviews/:itemId", (req, res) => applicationReviewPage(req, res));
  router.post("/queue/:facilityId/application-reviews/:itemId/decide", decisionForm, async (req, res) => {
    const token = sessionToken(req);
    const { facilityId, itemId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`staff-decide-application-${itemId}`, token))) throw notAvailable();
    const typed = {
      outcome: typeof req.body.outcome === "string" ? req.body.outcome.slice(0, 20) : "",
      reason: typeof req.body.reason === "string" ? req.body.reason.replace(/\r\n?/g, "\n").slice(0, 1200) : "",
      confirm: req.body.confirm === "yes",
    };
    try {
      const result = await workspaces.decideApplication({ token, facilityId, itemId, outcome: req.body.outcome, reason: req.body.reason, confirmed: req.body.confirm === "yes" });
      const next = result.outcome === "APPROVED_FOR_DELIVERY"
        ? deliveryNotice(result.delivery, "application")
        : result.outcome === "RETURNED_FOR_CORRECTION" ? "The participant can correct it and approve a new version. Nothing has been sent to the program."
          : "Nothing has been sent to the program.";
      return await queuePage(req, res, {
        notice: `Decision recorded for ${result.name}'s application: ${result.label}, at ${formatTime(result.decidedAt)}. The participant can see the outcome and your reason. ${next}`,
      });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      return applicationReviewPage(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error, typed });
    }
  });

  // Another round of delivery attempts for a held or failed delivery, asked for by a reviewer with review authority.
  for (const [path, method, kind, what] of [["reviews", "retryQuestionDelivery", "question", "question"], ["application-reviews", "retryApplicationDelivery", "application", "application"]]) {
    router.post(`/queue/:facilityId/${path}/:itemId/retry-delivery`, form, async (req, res) => {
      const token = sessionToken(req);
      const { facilityId, itemId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`staff-retry-delivery-${itemId}`, token))) throw notAvailable();
      try {
        const result = await workspaces[method]({ token, facilityId, itemId });
        return await queuePage(req, res, { notice: `Another delivery attempt for ${result.name}'s ${what}: ${deliveryNotice(result.attempt, what)}` });
      } catch (error) {
        if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
        return queuePage(req, res, { status: 409, notice: error.message });
      }
    });
  }

  const coverage = (req, res, extra) => render(req, res, "staff/coverage", async (token) => ({
    taskToken: work => actionToken(`handoff-coverage-${req.params.facilityId}-${work.kind}-${work.id}-${work.revision}`,token), channelToken: (id, revision) => actionToken(`staff-channels-${id}-${revision}`, token), pageTitle: "Facility coverage and authorizations", basePath: `/staff/coverage/${req.params.facilityId}/assignments`,
    ...await workspaces.coverage(token, req.params.facilityId),
  }), extra);
  for (const area of ["queue","coverage"]) {
    router.post("/" + area + "/:facilityId/handoff/:kind/:id", decisionForm, async (req,res) => {
      const token = sessionToken(req);
      const {facilityId,kind,id} = req.params;
      if (!token || !sameSecret(req.body?.csrf,actionToken(`handoff-${area}-${facilityId}-${kind}-${id}-${req.body?.revision}`,token))) throw notAvailable();
      const show = area === "queue" ? queuePage : coverage;
      try {
        await workspaces.handoff({token,facilityId,kind,id,body:req.body,supervisor:area === "coverage"});
        return show(req,res,{notice:"Review owner updated. The deadline and permissions are unchanged."});
      } catch (error) {
        if (!(error instanceof StaffProblem) || error.kind!=="changed") throw error;
        return show(req,res,{status:409,notice:error.message});
      }
    });
  }
  const supervisors = (req, res, extra) => render(req, res, "staff/supervisors", async (token) => ({
    pageTitle: "Supervisor access", basePath: "/staff/supervisors/assignments", ...await workspaces.supervisors(token),
  }), extra);

  router.get("/coverage", (req, res) => choose(req, res, "coverage", "Choose a facility", "/staff/coverage"));
  router.post("/coverage/:facilityId/channels", express.urlencoded({ extended: false, limit: "12kb", parameterLimit: 5 }), async (req, res) => {
    const token = sessionToken(req);
    const id = req.params.facilityId;
    if (!token || !sameSecret(req.body?.csrf, actionToken(`staff-channels-${id}-${req.body?.revision}`, token))) throw notAvailable();
    try {
      await workspaces.saveChannels({ token, id, programId: req.params.programId, body: req.body });
      return coverage(req, res, { notice: "Submission settings saved. Individual permissions have not changed." });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "changed") throw error;
      return coverage(req, res, { status: 409, notice: error.message });
    }
  });
  router.get("/coverage/:facilityId", (req, res) => coverage(req, res));
  router.get("/supervisors", (req, res) => supervisors(req, res));

  const noticeFor = (result) => result.restored
    ? `Access restored for ${result.name} (${result.role}). Work handed off during the suspension stays where it is; restoring access does not reclaim it.`
    : `Access suspended for ${result.name} (${result.role}). Their other assignments are unchanged.`;

  function mutation(action, scopeOf, show) {
    return async (req, res) => {
      const token = sessionToken(req);
      const { assignmentId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`staff-${action}-${assignmentId}`, token))) throw notAvailable();
      try {
        const result = await workspaces.change({
          token, scope: scopeOf(req), assignmentId, action, reason: req.body.reason, authorityConfirmed: req.body.authority === "yes",
        });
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
  for (const action of ["suspend", "restore"]) {
    router.post(`/coverage/:facilityId/assignments/:assignmentId/${action}`, form,
      mutation(action, (req) => ({ facilityId: req.params.facilityId }), coverage));
    router.post(`/supervisors/assignments/:assignmentId/${action}`, form,
      mutation(action, () => ({ administrator: true }), supervisors));
  }

  // Delegation: a supervisor authorizes or revokes one COIII assignment's capability management.
  const delegationNotice = (result) => result.delegated
    ? `${result.name} can now manage participant inquiry and application permissions at this facility. This is not review authority and grants no access to drafts or applications.`
    : `${result.name} can no longer manage participant inquiry and application permissions. Permissions already set for participants are unchanged.`;
  for (const [path, action] of [["delegate", "delegate"], ["revoke-delegation", "revoke"]]) {
    router.post(`/coverage/:facilityId/assignments/:assignmentId/${path}`, form, async (req, res) => {
      const token = sessionToken(req);
      const { assignmentId, facilityId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`staff-${path}-${assignmentId}`, token))) throw notAvailable();
      try {
        const result = await workspaces.changeDelegation({ token, facilityId, assignmentId, action, reason: req.body.reason });
        return await coverage(req, res, { notice: delegationNotice(result) });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        return coverage(req, res, {
          status: error.kind === "invalid" ? 400 : 409, problem: error,
          typed: { assignmentId, action: path, reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 500) : "" },
        });
      }
    });
  }

  // Question review authority: a supervisor authorizes or revokes one COIII assignment's review of participant questions.
  const reviewAuthorityNotice = (result) => result.authorized
    ? `${result.name} can now review participant questions in DOC review at this facility. This doesn't give access to drafts or let them manage participant permissions.`
    : `${result.name} can no longer review participant questions. Decisions already recorded are unchanged.`;
  for (const [path, action] of [["authorize-review", "authorize"], ["revoke-review", "revoke"]]) {
    router.post(`/coverage/:facilityId/assignments/:assignmentId/${path}`, form, async (req, res) => {
      const token = sessionToken(req);
      const { assignmentId, facilityId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`staff-${path}-${assignmentId}`, token))) throw notAvailable();
      try {
        const result = await workspaces.changeReviewAuthority({ token, facilityId, assignmentId, action, reason: req.body.reason });
        return await coverage(req, res, { notice: reviewAuthorityNotice(result) });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        return coverage(req, res, {
          status: error.kind === "invalid" ? 400 : 409, problem: error,
          typed: { assignmentId, action: path, reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 500) : "" },
        });
      }
    });
  }

  // Application review authority: a supervisor authorizes or revokes one COIII assignment's review of participant
  // applications. It is separate from question review authority and from the permission-management delegation.
  const applicationReviewAuthorityNotice = (result) => result.authorized
    ? `${result.name} can now review participant applications in DOC review at this facility. This doesn't give question review authority or access to drafts, and doesn't let them manage participant permissions.`
    : `${result.name} can no longer review participant applications. Decisions already recorded are unchanged.`;
  for (const [path, action] of [["authorize-application-review", "authorize"], ["revoke-application-review", "revoke"]]) {
    router.post(`/coverage/:facilityId/assignments/:assignmentId/${path}`, form, async (req, res) => {
      const token = sessionToken(req);
      const { assignmentId, facilityId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`staff-${path}-${assignmentId}`, token))) throw notAvailable();
      try {
        const result = await workspaces.changeApplicationReviewAuthority({ token, facilityId, assignmentId, action, reason: req.body.reason });
        return await coverage(req, res, { notice: applicationReviewAuthorityNotice(result) });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        return coverage(req, res, {
          status: error.kind === "invalid" ? 400 : 409, problem: error,
          typed: { assignmentId, action: path, reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 500) : "" },
        });
      }
    });
  }

  // Participant capability management: only a COIII holding a delegation for this facility. The URL names a
  // candidate facility and participant; the service re-checks the delegation and the participant's current
  // facility on every request, and search criteria never appear in a URL.
  const base = (req) => `/staff/capabilities/${req.params.facilityId}`;
  const lookupPage = (req, res, { results = null, ...extra } = {}) => render(req, res, "staff/capabilities", async (token) => ({
    pageTitle: "Participant permissions", basePath: base(req), results,
    ...(results ?? await workspaces.facilityPage(token, req.params.facilityId)),
  }), extra);
  const participantPage = (req, res, extra) => render(req, res, "staff/capability-participant", async (token) => ({
    pageTitle: "Participant permissions", basePath: base(req), ...await workspaces.participantCapabilities(token, req.params.facilityId, req.params.profileId),
  }), extra);

  router.get("/capabilities", (req, res) => choose(req, res, "capabilities", "Choose a facility", "/staff/capabilities"));
  router.get("/capabilities/:facilityId", (req, res) => lookupPage(req, res));
  router.post("/capabilities/:facilityId/lookup", form, async (req, res) => {
    const token = sessionToken(req);
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`staff-lookup-${req.params.facilityId}`, token))) throw notAvailable();
    try {
      const results = await workspaces.lookupParticipants(token, req.params.facilityId, req.body.q);
      return await lookupPage(req, res, { results });
    } catch (error) {
      if (!(error instanceof StaffProblem) || error.kind !== "invalid") throw error;
      return lookupPage(req, res, { status: 400, problem: error, typedQuery: typeof req.body.q === "string" ? req.body.q.slice(0, 64) : "" });
    }
  });
  router.get("/capabilities/:facilityId/participants/:profileId", (req, res) => participantPage(req, res));

  const capabilityNotice = (result) => {
    const state = `${result.label} turned ${result.enabled ? "on" : "off"} for ${result.name}.`;
    if (!result.enabled) return `${state} Drafts and any permitted existing responses or withdrawal are not affected.`;
    return result.effective.allowed
      ? `${state} New ${result.kind} can be started at this facility. Consent, review and provider checks still apply to each one.`
      : `${state} It is saved, but new ${result.kind} are still not available: ${result.effective.blockerText.join(" ")}`;
  };
  for (const kind of ["inquiries", "applications"]) {
    router.post(`/capabilities/:facilityId/participants/:profileId/${kind}`, form, async (req, res) => {
      const token = sessionToken(req);
      const { facilityId, profileId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`staff-${kind}-${profileId}`, token))) throw notAvailable();
      try {
        const result = await workspaces.setCapability({
          token, facilityId, profileId, kind, enabled: req.body.set === "on" ? true : req.body.set === "off" ? false : null,
          reason: req.body.reason, revision: req.body.revision,
        });
        return await participantPage(req, res, { notice: capabilityNotice(result) });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        return participantPage(req, res, {
          status: error.kind === "invalid" ? 400 : 409, problem: error,
          typed: { kind, set: req.body.set === "on" ? "on" : "off", reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 500) : "" },
        });
      }
    });
  }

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
