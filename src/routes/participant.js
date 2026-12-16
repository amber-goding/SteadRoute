import express, { Router } from "express";
import { newToken, sameSecret } from "../auth/secrets.js";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { WARNING_MS } from "../auth/participant-auth.js";
import { participantCookies } from "../auth/participant-cookies.js";
import { readSavedAction } from "../participant/saved-programs.js";
import { NO_INQUIRY_DRAFTS, STAGE_LABELS } from "../participant/inquiry-drafts.js";
import { NO_APPLICATION_DRAFTS, PLANNING_PATH, STAGE_LABELS as APPLICATION_STAGE_LABELS } from "../participant/application-drafts.js";
import { clientIp } from "../client-ip.js";

const readForm = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const readAccessForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 5 });
// Question drafts: up to 1,000 characters of question text (up to 12 encoded bytes each), a topic, revision and token.
const readQuestionForm = express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 6 });
// Application drafts: up to 30 answers of up to 300 characters (up to 12 encoded bytes each), a revision and a token.
const readApplicationForm = express.urlencoded({ extended: false, limit: "128kb", parameterLimit: 40 });
// Your information: six fields of up to 300 characters, up to six copy choices, the release choice, the confirmation, two
// revisions and a token. The planning page: six fields, a revision and a token.
const readInformationForm = express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 24 });
const readPlanningForm = express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 12 });
const signInUrl = (id) => `/participant/sign-in/${id}`;

export function participantRouter(auth, config, enrollment, saved, inquiries = NO_INQUIRY_DRAFTS, applications = NO_APPLICATION_DRAFTS) {
  const router = Router();
  const { session: sessionCookie, login: loginCookie, options: cookieOptions, sessionToken } = participantCookies(config);

  // Earlier development builds scoped the session cookie to /participant. Clear that copy
  // when the session changes so two cookies of one name are never sent together.
  const clearLegacyCookie = (res) => {
    if (!config.isProduction) res.clearCookie(sessionCookie, { ...cookieOptions, path: "/participant" });
  };

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.locals.currentSection = "participant";
    next();
  });

  async function renderEntry(res, { status = 200, message } = {}) {
    res.status(status).render("participant/entry", {
      pageTitle: "Participant access", message, isDemo: auth.isDemo, facilities: await auth.listDemoFacilities(),
    });
  }

  async function facilityRequired(req, res, next) {
    const facility = await auth.findFacility(req.params.facilityId);
    if (!facility) return renderEntry(res, { status: 404, message: "This facility sign-in link is unavailable. Ask facility staff for the current link." });
    res.locals.facility = facility;
    next();
  }

  function browserToken(req, res) {
    let csrf = readCookie(req, loginCookie);
    if (!csrf) {
      csrf = newToken();
      res.cookie(loginCookie, csrf, { ...cookieOptions, maxAge: 10 * 60_000 });
    }
    return csrf;
  }

  function renderSignIn(req, res, status = 200, error = null) {
    res.status(status).render("participant/sign-in", {
      pageTitle: error ? "Sign-in issue" : "Participant sign-in",
      csrf: actionToken(`sign-in:${res.locals.facility.id}`, browserToken(req, res)),
      action: signInUrl(res.locals.facility.id), isDemo: auth.isDemo, error, canUseCode: !!enrollment,
    });
  }

  router.get("/sign-in", (req, res) => renderEntry(res));
  router.get("/sign-in/:facilityId", facilityRequired, (req, res) => renderSignIn(req, res));
  router.post("/sign-in/:facilityId", readForm, facilityRequired, async (req, res) => {
    const secret = readCookie(req, loginCookie);
    const facility = res.locals.facility;
    if (!secret || !sameSecret(req.body?.csrf, actionToken(`sign-in:${facility.id}`, secret))) {
      return renderSignIn(req, res, 403, "The sign-in form has expired. Enter your details and try again.");
    }
    const result = await auth.signIn({ facility, docNumber: req.body.docNumber, password: req.body.password, ip: clientIp(req) });
    if (result.status === "limited") {
      return renderSignIn(req, res, 429, "Too many sign-in attempts. Wait 15 minutes and try again.");
    }
    if (result.status !== "ok") {
      return renderSignIn(req, res, 401, "We couldn't sign you in. Check your facility link, DOC number and password.");
    }
    await auth.signOut(sessionToken(req));
    res.clearCookie(loginCookie, cookieOptions);
    clearLegacyCookie(res);
    res.cookie(sessionCookie, result.token, cookieOptions);
    res.redirect(303, "/participant");
  });

  if (enrollment) {
    for (const [segment, purpose, title] of [
      ["activate", "ACTIVATION", "Activate your participant account"],
      ["reset", "RESET", "Reset your participant password"],
    ]) {
      const endpoint = `/${segment}/:facilityId`;
      function renderAccess(req, res, status = 200, error = null) {
        const facilityId = res.locals.facility.id;
        res.status(status).render("participant/access-code", {
          pageTitle: title, action: `/participant/${segment}/${facilityId}`,
          signIn: signInUrl(facilityId), csrf: actionToken(`${purpose}:${facilityId}`, browserToken(req, res)),
          isDemo: auth.isDemo, error, isReset: purpose === "RESET",
        });
      }
      router.get(endpoint, facilityRequired, (req, res) => renderAccess(req, res));
      router.post(endpoint, readAccessForm, facilityRequired, async (req, res) => {
        const browser = readCookie(req, loginCookie);
        const facility = res.locals.facility;
        if (!browser || !sameSecret(req.body?.csrf, actionToken(`${purpose}:${facility.id}`, browser))) {
          return renderAccess(req, res, 403, "The form has expired. Enter your details and try again.");
        }
        const { docNumber, code, password, confirmation } = req.body;
        const result = await enrollment.redeem({ facility, purpose, docNumber, code, password, confirmation, ip: clientIp(req) });
        if (result.status === "password") return renderAccess(req, res, 400, result.problem);
        if (result.status === "limited") return renderAccess(req, res, 429, "Too many attempts. Wait 15 minutes and try again.");
        if (result.status === "busy") return renderAccess(req, res, 503, "The service is busy. Try again shortly.");
        if (result.status !== "ok") {
          return renderAccess(req, res, 400, "We couldn't use that code. Check the facility link, DOC number and code, or ask staff for a new code.");
        }
        res.clearCookie(loginCookie, cookieOptions);
        return res.render("participant/access-complete", {
          pageTitle: purpose === "RESET" ? "Password reset" : "Participant account activated",
          isReset: purpose === "RESET", signIn: signInUrl(facility.id),
        });
      });
    }
  }

  // The workspace, with the saved programs read for this request. After a
  // removal the shortlist shown is read back from the store with the outcome.
  // `endedMessage` replaces the signed-out wording when the session ends just
  // before this page, so it stays true about a change that already succeeded.
  async function renderWorkspace(req, res, { status = 200, outcome = null, questionNotice = null, applicationNotice = null, endedMessage = null } = {}) {
    const token = sessionToken(req);
    const session = await auth.readSession(token);
    if (!session) {
      if (token) res.clearCookie(sessionCookie, cookieOptions);
      return renderEntry(res, {
        status: token ? 401 : 200,
        message: token ? endedMessage ?? "Your session ended. Sign in again to continue." : null,
      });
    }
    const warningMessage = session.absoluteFirst
      ? "Your session is about to end. Sign in again after it ends."
      : "Your session is about to end. Choose Continue session to stay signed in.";
    const viewer = outcome?.viewer ?? await saved.viewer(req);
    res.status(status).render("participant/workspace", {
      pageTitle: "Participant workspace", ...session, warningMs: WARNING_MS, warningMessage, isDemo: auth.isDemo,
      continueToken: actionToken("continue", token), signOutToken: actionToken("sign-out", token),
      saved: viewer?.signedIn ? viewer : null,
      shortlist: viewer?.signedIn ? await saved.shortlist(viewer) : [],
      applications: applications.enabled ? { entries: await applications.workspace(session), notice: applicationNotice, stageLabels: APPLICATION_STAGE_LABELS, planningUrl: PLANNING_PATH } : null,
      questions: inquiries.enabled ? { entries: await inquiries.workspace(session), notice: questionNotice, stageLabels: STAGE_LABELS } : null,
      scripts: ["/assets/js/participant-session.js"],
    });
  }

  router.get("/", (req, res) => renderWorkspace(req, res));

  // Removing a saved program from the workspace. Saving happens from results
  // and program pages.
  router.post("/saved", readForm, async (req, res) => {
    const request = readSavedAction(req.body);
    const target = request?.action === "remove" ? request : { action: "remove", programLocationId: "" };
    const outcome = await saved.act(req, { ...target, csrf: req.body?.csrf });
    if (!outcome.viewer?.signedIn) {
      if (sessionToken(req)) res.clearCookie(sessionCookie, cookieOptions);
      return renderEntry(res, { status: 401, message: outcome.viewer?.notice?.message ?? "Sign in to use the participant workspace." });
    }
    return renderWorkspace(req, res, { status: outcome.status, outcome });
  });

  // One response for the question and application pages: the service decides what to show. `notice` names which
  // workspace section a workspace outcome belongs to.
  const respond = (req, res, notice) => async (result) => {
    if (result.kind === "signed-out") {
      if (sessionToken(req)) res.clearCookie(sessionCookie, cookieOptions);
      return renderEntry(res, { status: result.status, message: result.message });
    }
    // A draft that is not this participant's own looks exactly like one that does not exist.
    if (result.kind === "not-found") return res.status(404).render("errors/not-found", { pageTitle: "Page not found" });
    if (result.kind === "program-unavailable") {
      return res.status(404).render("program-unavailable", { pageTitle: "Program not available", fromComparison: false, appliedQuery: null });
    }
    if (result.kind === "redirect") return res.redirect(303, result.location);
    if (result.kind === "workspace") return renderWorkspace(req, res, { status: result.status, [notice]: result.notice, endedMessage: result.endedMessage ?? null });
    return res.status(result.status).render(result.view, result.locals);
  };

  if (applications.enabled) {
    // Private application drafts: start, save and resume. Answers are only ever in a POST body.
    const reply = (req, res) => respond(req, res, "applicationNotice");
    router.get("/applications/new/:programLocationId", async (req, res) => reply(req, res)(await applications.newForm(req, req.params.programLocationId)));
    router.post("/applications/new/:programLocationId", readForm, async (req, res) => reply(req, res)(await applications.create(req, req.params.programLocationId, req.body)));
    router.get("/applications/:draftId", async (req, res) => reply(req, res)(await applications.show(req, req.params.draftId)));
    router.post("/applications/:draftId", readApplicationForm, async (req, res) => reply(req, res)(await applications.save(req, req.params.draftId, req.body)));
    // Your information (explicit copy from the planning profile, application-only edits, confirmation) and the
    // read-only review. Values are only ever in a POST body.
    router.get("/applications/:draftId/information", async (req, res) => reply(req, res)(await applications.information(req, req.params.draftId)));
    router.post("/applications/:draftId/information", readInformationForm, async (req, res) => reply(req, res)(await applications.saveInformation(req, req.params.draftId, req.body)));
    // The final review with explicit approval of the exact saved version; Make changes revokes an unused approval.
    router.get("/applications/:draftId/review", async (req, res) => reply(req, res)(await applications.review(req, req.params.draftId)));
    router.post("/applications/:draftId/review", readForm, async (req, res) => reply(req, res)(await applications.approve(req, req.params.draftId, req.body)));
    router.post("/applications/:draftId/changes", readForm, async (req, res) => reply(req, res)(await applications.makeChanges(req, req.params.draftId, req.body)));
    // Withdraw an application that is in DOC review or approved for delivery and not yet delivered.
    router.post("/applications/:draftId/offer", readApplicationForm, async (req, res) => reply(req, res)(await applications.answerOffer(req, req.params.draftId, req.body)));
    router.post("/applications/:draftId/withdraw", readForm, async (req, res) => reply(req, res)(await applications.withdraw(req, req.params.draftId, req.body)));
    router.post("/applications/:draftId/correct", readForm, async (req, res) => reply(req, res)(await applications.correct(req, req.params.draftId, req.body)));
    // The participant's own reusable planning information.
    router.get("/planning", async (req, res) => reply(req, res)(await applications.planning(req)));
    router.post("/planning", readPlanningForm, async (req, res) => reply(req, res)(await applications.savePlanning(req, req.body)));
  }

  if (inquiries.enabled) {
    // Private question drafts. Every handler starts from the session cookie; the question text is only ever in a POST body.
    const reply = (req, res) => respond(req, res, "questionNotice");
    router.get("/questions/new/:programLocationId", async (req, res) => reply(req, res)(await inquiries.newForm(req, req.params.programLocationId)));
    router.post("/questions/new/:programLocationId", readQuestionForm, async (req, res) => reply(req, res)(await inquiries.create(req, req.params.programLocationId, req.body)));
    router.get("/questions/:draftId", async (req, res) => reply(req, res)(await inquiries.show(req, req.params.draftId)));
    router.post("/questions/:draftId", readQuestionForm, async (req, res) => reply(req, res)(await inquiries.save(req, req.params.draftId, req.body)));
    // Final review and explicit approval of the exact saved version; Make changes revokes an unused approval.
    router.get("/questions/:draftId/review", async (req, res) => reply(req, res)(await inquiries.reviewForm(req, req.params.draftId)));
    router.post("/questions/:draftId/review", readForm, async (req, res) => reply(req, res)(await inquiries.approve(req, req.params.draftId, req.body)));
    router.post("/questions/:draftId/changes", readForm, async (req, res) => reply(req, res)(await inquiries.makeChanges(req, req.params.draftId, req.body)));
    // Withdraw a question that is in DOC review or approved for delivery and not yet delivered.
    router.post("/questions/:draftId/correct", readForm, async (req, res) => reply(req, res)(await inquiries.correct(req, req.params.draftId, req.body)));
    router.post("/questions/:draftId/withdraw", readForm, async (req, res) => reply(req, res)(await inquiries.withdraw(req, req.params.draftId, req.body)));
    router.get("/questions/:draftId/discard", async (req, res) => reply(req, res)(await inquiries.discardForm(req, req.params.draftId)));
    router.post("/questions/:draftId/discard", readForm, async (req, res) => reply(req, res)(await inquiries.discard(req, req.params.draftId, req.body)));
  }

  const sessionAction = (action) => async (req, res) => {
    const token = sessionToken(req);
    if (!token) return renderEntry(res, { status: 401, message: "Sign in to use the participant workspace." });
    if (!sameSecret(req.body?.csrf, actionToken(action, token))) {
      return renderEntry(res, { status: 403, message: "This action could not be verified. Open your workspace and try again." });
    }
    if (action === "continue") {
      await auth.continueSession(token);
      return res.redirect(303, "/participant");
    }
    await auth.signOut(token);
    res.clearCookie(sessionCookie, cookieOptions);
    clearLegacyCookie(res);
    return res.redirect(303, "/participant/signed-out");
  };
  router.post("/continue", readForm, sessionAction("continue"));
  router.post("/sign-out", readForm, sessionAction("sign-out"));

  router.get("/signed-out", async (req, res) => {
    if (await auth.readSession(sessionToken(req))) return res.redirect(303, "/participant");
    return renderEntry(res, { message: "You've signed out." });
  });
  return router;
}
