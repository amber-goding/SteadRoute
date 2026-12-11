import express from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../provider/workspaces.js";
import { CHANNELS_OFF, CHANGE_LABELS, FIXED_ANSWERS, QUESTION_LIMITS, QUESTION_TYPES, REVIEW_CHECKS, SENSITIVE_NOTE, echoQuestion, questionStrings } from "../provider/application-forms.js";

// Application form routes (PRD section 11, AC12, wireframes 13 and 15), added to the provider router so they share its
// session, workstation gate and error handling. The URL names a candidate program, location, question or version; the
// service re-checks authority, scope and the exact revision on every read and every write. Form fields never name a
// program, organization, role or actor.

// A question form: the token, the form ID and revision, the eight question fields, with room for a spoofed field (ignored).
// Ten choices of 100 characters fit well inside the size limit.
const questionForm = express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 16 });
// Starting, removing, moving and submitting: the token, IDs, revision, direction or digest and the attestation.
const smallForm = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 10 });
// A review decision: the token, submission, revision, digest, three checks or a reason of up to 500 characters.
const decisionForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 12 });
const field = (value) => (typeof value === "string" ? value : "");
const quoted = (text) => `“${text}”`;
const EMPTY_DECISION = Object.freeze({ action: "", reason: "", checks: Object.freeze({}) });
const EMPTY_QUESTION = Object.freeze({ type: "", prompt: "", help: "", required: false, choices: "", numberMin: "", numberMax: "", numberUnit: "" });
const options = { QUESTION_TYPES, QUESTION_LIMITS, FIXED_ANSWERS, CHANGE_LABELS, SENSITIVE_NOTE, CHANNELS_OFF };

export function addFormRoutes(router, { render, cookie, workspaces, notAvailable }) {
  const sessionToken = (req) => readCookie(req, cookie);
  const base = (req) => `/provider/programs/${req.params.programId}/forms/${req.params.locationId}`;

  const formView = (req, res, extra = {}) => render(req, res, "provider/form", async (token) => ({
    pageTitle: "Application form", base: base(req), ...options, ...await workspaces.form(token, req.params.programId, req.params.locationId),
    typed: extra.typed ?? EMPTY_QUESTION, attestTyped: extra.attestTyped ?? false,
  }), extra);
  router.get("/programs/:programId/forms/:locationId", (req, res) => formView(req, res));

  const questionView = (req, res, extra = {}) => render(req, res, "provider/form-question", async (token) => {
    const data = await workspaces.formQuestion(token, req.params.programId, req.params.locationId, req.params.questionId);
    return { pageTitle: "Edit a question", base: base(req), ...options, ...data, typed: extra.typed ?? (data.question ? questionStrings(data.question) : EMPTY_QUESTION) };
  }, extra);
  router.get("/programs/:programId/forms/:locationId/questions/:questionId", (req, res) => questionView(req, res));

  router.get("/programs/:programId/forms/:locationId/versions/:versionId", (req, res) => render(req, res, "provider/form-version", async (token) => ({
    pageTitle: "Application form version", base: base(req), ...options, ...await workspaces.formVersion(token, req.params.programId, req.params.locationId, req.params.versionId),
  })));

  // Every editor action needs a live session and a form token bound to that session, the action and the location. A
  // refused or stale request writes nothing and shows the form as it is now (or the question with what was typed).
  function editorAction(action, describe, onInvalid) {
    return async (req, res) => {
      const token = sessionToken(req);
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`provider-form-${action}-${req.params.locationId}`, token))) throw notAvailable();
      let result;
      try {
        result = await workspaces.formAction(action, {
          token, programId: req.params.programId, locationId: req.params.locationId, questionId: req.params.questionId,
          formId: field(req.body.formId), revision: field(req.body.revision), base: field(req.body.base), direction: field(req.body.direction), digest: field(req.body.digest), body: req.body,
        });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        if (error.kind === "invalid" && onInvalid) return onInvalid(req, res, error);
        return formView(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error });
      }
      return formView(req, res, { notice: describe(result) });
    };
  }
  const saved = "The draft is saved and not published.";
  router.post("/programs/:programId/forms/:locationId/start", smallForm, editorAction("start", (r) => (r.baseNumber
    ? `Draft ${r.number} of the application form started from published version ${r.baseNumber}, with its questions copied. Version ${r.baseNumber} stays published until a designated reviewer publishes a replacement.`
    : `Draft ${r.number} of the application form started. It has no questions yet and is not published.`)));
  router.post("/programs/:programId/forms/:locationId/questions", questionForm, editorAction("add",
    (r) => `Question ${r.position} added: ${quoted(r.prompt)}. ${saved}`,
    (req, res, error) => formView(req, res, { status: 400, problem: error, typed: echoQuestion(req.body) })));
  router.post("/programs/:programId/forms/:locationId/questions/:questionId", questionForm, editorAction("save",
    (r) => (r.unchanged ? "Nothing was saved because nothing changed." : `Question ${r.position} saved: ${quoted(r.prompt)}. ${saved}`),
    (req, res, error) => questionView(req, res, { status: 400, problem: error, typed: echoQuestion(req.body) })));
  router.post("/programs/:programId/forms/:locationId/questions/:questionId/remove", smallForm, editorAction("remove", (r) => `Question removed: ${quoted(r.prompt)}. ${saved}`));
  router.post("/programs/:programId/forms/:locationId/questions/:questionId/move", smallForm, editorAction("move", (r) => `${quoted(r.prompt)} is now question ${r.position}. ${saved}`));
  router.post("/programs/:programId/forms/:locationId/submit", smallForm, editorAction("submit",
    (r) => `Draft ${r.number} submitted for review with ${r.questions} question${r.questions === 1 ? "" : "s"}. It is locked while a designated reviewer who didn't work on it decides it. ${CHANNELS_OFF}`,
    (req, res, error) => formView(req, res, { status: 400, problem: error, attestTyped: false })));

  // Form review: designated reviewers only, rechecked on every read and every decision.
  router.get("/form-reviews", (req, res) => render(req, res, "provider/form-reviews", async (token) => ({ pageTitle: "Application form review", ...await workspaces.formReviews(token) })));
  // What a reviewer typed is shown again only on a validation error for the same pending submission, revision and
  // questions as the page now shows. Anything else (a stale or repeated decision, or a submission that changed while the
  // page re-rendered) starts from empty checks, so publishing newer questions always needs fresh confirmation.
  // `render` spreads its last argument over the loaded data, so what was typed is kept out of it and decided here.
  const reviewView = (req, res, { typed, ...extra } = {}) => render(req, res, "provider/form-review", async (token) => {
    const data = await workspaces.formReview(token, req.params.versionId);
    const same = Boolean(typed?.validation && data.pending && typed.submission === data.pending.id && typed.revision === String(data.pending.revision) && typed.digest === data.digest);
    return {
      pageTitle: "Review an application form", versionId: req.params.versionId, ...options, checks: REVIEW_CHECKS, ...data,
      typed: same ? typed : EMPTY_DECISION, checksCleared: Boolean(typed?.checked) && !same && data.canDecide,
    };
  }, extra);
  router.get("/form-reviews/:versionId", (req, res) => reviewView(req, res));

  function decision(action, perform, describe) {
    return async (req, res) => {
      const token = sessionToken(req);
      const { versionId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`provider-form-${action}-${versionId}`, token))) throw notAvailable();
      let result;
      try {
        result = await perform({ token, versionId, submissionId: field(req.body.submission), revision: field(req.body.revision), digest: field(req.body.digest), reason: req.body.reason, body: req.body });
      } catch (error) {
        if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
        const checks = Object.fromEntries(Object.keys(REVIEW_CHECKS).map((key) => [key, req.body?.[`check_${key}`] === "yes"]));
        const typed = {
          action, submission: field(req.body.submission), revision: field(req.body.revision), digest: field(req.body.digest),
          reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 540) : "", checks,
          // A refused decision never carries its checks forward: only a validation error shows them again (see reviewView).
          validation: error.kind === "invalid", checked: Object.values(checks).some(Boolean),
        };
        return reviewView(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error, typed });
      }
      return reviewView(req, res, { notice: describe(result) });
    };
  }
  router.post("/form-reviews/:versionId/return", decisionForm, decision("return", (form) => workspaces.returnForm(form),
    (r) => `Draft ${r.number} of the ${r.program} application form was returned to its listing editors with your reason. Nothing was published.`));
  router.post("/form-reviews/:versionId/publish", decisionForm, decision("publish", (form) => workspaces.publishForm(form),
    (r) => `Version ${r.number} of the ${r.program} application form is published${r.previous ? `, replacing version ${r.previous}, which is kept unchanged and stays readable by its ID` : ""}. ${CHANNELS_OFF}`));
}
