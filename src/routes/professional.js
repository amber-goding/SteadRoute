import express, { Router } from "express";
import { actionToken, isLocalBrowser, readCookie } from "../auth/browser-tokens.js";
import { newToken, sameSecret } from "../auth/secrets.js";
import { CHALLENGE_MS, PROFESSIONAL_IDLE_MS, PROFESSIONAL_WARNING_MS } from "../auth/professional-auth.js";
import { clientIp } from "../client-ip.js";

const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const roles = {
  COIII: "COIII", SUPERVISOR: "Facility supervisor", PROVIDER_MANAGER: "Provider manager",
  LISTING_EDITOR: "Listing editor", INTAKE_STAFF: "Intake staff", DESIGNATED_REVIEWER: "Designated reviewer",
  SENSITIVE_QUESTION_REVIEWER: "Sensitive-question reviewer", ADMINISTRATOR: "Administrator",
};

export function professionalCookies(config, workstationOnly = false, mixedWorkstation = false, hostedDoc = false) {
  const prefix = mixedWorkstation ? "demo-enroll-" : workstationOnly ? "demo-doc-" : config.isProduction ? "__Host-" : "";
  // The hosted DOC address names its own cookies, so a DOC session can never be mistaken for a main-site one, even when
  // both addresses share a host name during local checks.
  const name = hostedDoc ? "steadroute-doc-professional" : "steadroute-professional";
  return {
    session: `${prefix}${name}`, challenge: `${prefix}${name}-challenge`,
    login: `${prefix}${name}-login`,
    options: { path: "/", httpOnly: true, sameSite: "strict", secure: config.isProduction },
  };
}

// The cookies of the sign-in mode `auth` was built for.
export function professionalCookiesFor(config, auth) {
  return professionalCookies(config, auth.workstationOnly, auth.mixedWorkstation, auth.hostedDoc);
}

export function professionalSessionView(session, token) {
  return {
    ...session, warningMs: PROFESSIONAL_WARNING_MS,
    continueToken: actionToken("professional-continue", token), signOutToken: actionToken("professional-sign-out", token),
    warningMessage: session.absoluteFirst
      ? "Your session is about to end. Sign in again after it ends."
      : "Your session is about to end. Choose Continue session to stay signed in.",
    scripts: ["/assets/js/participant-session.js"],
  };
}

// Roles whose holders invite, review or recover other professionals on the hosted web address. A facility supervisor's
// enrollment work belongs to the DOC address (src/auth/professional-enrollment.js webEnrollmentAuthority), so it is
// not offered here; src/staff/workspaces.js offers it at the DOC address and in the local demo.
const webEnrollmentRoles = ["ADMINISTRATOR", "DESIGNATED_REVIEWER", "PROVIDER_MANAGER"];

// `enrollment` (hosted web address): enrollment and recovery are served beside the provider and reviewer workspaces.
export function professionalRouter(auth, config, { workspaces = null, providerWorkspaces = null, enrollment = false } = {}) {
  const router = Router();
  const cookies = professionalCookiesFor(config, auth);
  const sessionToken = (req) => readCookie(req, cookies.session);
  const challengeToken = (req) => readCookie(req, cookies.challenge);

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (auth.isDemo && !isLocalBrowser(req)) return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
    next();
  });

  function renderSignIn(req, res, { status = 200, error = null, notice = null } = {}) {
    let token = readCookie(req, cookies.login);
    if (!token) {
      token = newToken();
      res.cookie(cookies.login, token, { ...cookies.options, maxAge: 10 * 60_000 });
    }
    return res.status(status).render("professional/sign-in", {
      pageTitle: auth.workstationOnly || auth.hostedDoc ? "DOC workstation sign-in" : "Professional sign-in",
      error, notice, isDemo: auth.isDemo, workstationOnly: auth.workstationOnly, mixedWorkstation: auth.mixedWorkstation,
      hostedDoc: auth.hostedDoc, refusesDoc: auth.refusesAccounts,
      csrf: actionToken("professional-password", token),
    });
  }

  function restart(req, res) {
    res.clearCookie(cookies.challenge, cookies.options);
    return renderSignIn(req, res, { status: 401, error: "This sign-in attempt ended. Enter your email and password again." });
  }

  async function renderFactor(req, res, status = 200, error = null) {
    const token = challengeToken(req);
    const challenge = await auth.inspectChallenge(token);
    if (!challenge) return restart(req, res);
    return res.status(status).render("professional/factor", {
      pageTitle: challenge.setupKey ? "Set up your authenticator" : "Verify your sign-in",
      setupKey: challenge.setupKey, error, expiresIn: challenge.expiresIn, warningMs: PROFESSIONAL_WARNING_MS,
      scripts: ["/assets/js/participant-session.js"],
      csrf: actionToken("professional-factor", token), cancelToken: actionToken("professional-cancel", token),
    });
  }

  router.get("/sign-in", (req, res) => renderSignIn(req, res));
  router.post("/sign-in", form, async (req, res) => {
    const browser = readCookie(req, cookies.login);
    if (!browser || !sameSecret(req.body?.csrf, actionToken("professional-password", browser))) {
      return renderSignIn(req, res, { status: 403, error: "The sign-in form expired. Enter your details and try again." });
    }
    // On the hosted DOC address, requireWorkstation (src/hosted/workstation.js) has already found this browser's current
    // grant; the sign-in records the session under that grant, or refuses if it ended meanwhile.
    const result = await auth.start({
      email: req.body.email, password: req.body.password, ip: clientIp(req), previousToken: sessionToken(req), workstationGrant: res.locals.workstationGrant,
    });
    if (result.status === "workstation") return res.status(403).render("errors/doc-workstation", { pageTitle: "DOC workstation required", hostedDoc: true });
    if (result.status === "limited") {
      return renderSignIn(req, res, { status: 429, error: "Too many sign-in attempts. Wait 15 minutes and try again." });
    }
    if (result.status !== "ok") return renderSignIn(req, res, { status: 401, error: "We couldn't sign you in. Check your organizational email and password." });
    await auth.cancelChallenge(challengeToken(req));
    res.clearCookie(cookies.login, cookies.options);
    if (result.passwordComplete) {
      res.cookie(cookies.session, result.token, cookies.options);
      return res.redirect(303, auth.workstationOnly ? "/staff/queue" : "/professional");
    }
    res.cookie(cookies.challenge, result.token, { ...cookies.options, maxAge: CHALLENGE_MS });
    return res.redirect(303, "/professional/factor");
  });

  router.get("/factor", (req, res) => renderFactor(req, res));
  router.post("/factor", form, async (req, res) => {
    const token = challengeToken(req);
    if (!token || !sameSecret(req.body?.csrf, actionToken("professional-factor", token))) {
      return renderFactor(req, res, 403, "This form could not be verified. Try again.");
    }
    const result = await auth.verifyFactor({ token, code: req.body.code, method: req.body.method, previousToken: sessionToken(req) });
    if (result.status === "expired") return restart(req, res);
    if (result.status !== "ok") return renderFactor(req, res, 401, "We couldn't verify that code. Check it or wait for a fresh authenticator code.");
    res.clearCookie(cookies.challenge, cookies.options);
    res.cookie(cookies.session, result.token, cookies.options);
    if (result.recoveryCodes.length) {
      return res.render("professional/recovery-codes", {
        pageTitle: "Save your recovery codes", codes: result.recoveryCodes,
        expiresIn: PROFESSIONAL_IDLE_MS, warningMs: PROFESSIONAL_WARNING_MS,
        scripts: ["/assets/js/participant-session.js"],
      });
    }
    return res.redirect(303, "/professional");
  });
  router.post("/cancel", form, async (req, res) => {
    const token = challengeToken(req);
    if (!token || !sameSecret(req.body?.csrf, actionToken("professional-cancel", token))) {
      return renderFactor(req, res, 403, "This form could not be verified. Try again.");
    }
    await auth.cancelChallenge(token);
    res.clearCookie(cookies.challenge, cookies.options);
    return res.redirect(303, "/professional/sign-in");
  });

  router.get("/", async (req, res) => {
    const token = sessionToken(req);
    const session = await auth.readSession(token);
    if (!session) {
      if (token) res.clearCookie(cookies.session, cookies.options);
      return renderSignIn(req, res, {
        status: token ? 401 : 200, notice: token ? "Your session ended. Sign in again to continue." : null,
      });
    }
    if (auth.workstationOnly) return res.redirect(303, "/staff/queue");
    // Offer only the workspaces the current assignments authorize. A COIII with a single facility and
    // nothing else goes straight to that facility's queue.
    // On the hosted web address only the provider and reviewer workspaces (and, with the presenter mailbox, enrollment)
    // exist, so facility destinations start empty.
    const noFacilities = { queues: [], coverage: [], capabilities: [], supervisorAccess: false,
      enrollment: enrollment && session.assignments.some(({ permissionGroup }) => webEnrollmentRoles.includes(permissionGroup)) };
    const destinations = workspaces ? await workspaces.destinations(token).catch(() => null) : providerWorkspaces ? noFacilities : null;
    // Provider programs come from verified provider assignments only; a manager role alone adds no intake.
    const provider = providerWorkspaces ? await providerWorkspaces.destinations(token).catch(() => null) : null;
    if (destinations) {
      destinations.programs = provider?.programs ?? [];
      destinations.restorations = provider?.restorations ?? false;
    }
    const noStaffWork = destinations && !destinations.queues.length && !destinations.coverage.length && !destinations.capabilities.length && !destinations.supervisorAccess;
    if (destinations && destinations.queues.length === 1 && !destinations.coverage.length && !destinations.capabilities.length && !destinations.supervisorAccess && !destinations.enrollment && !destinations.programs.length && !destinations.restorations) {
      return res.redirect(303, `/staff/queue/${destinations.queues[0].id}`);
    }
    // Listing editors and intake staff with exactly one program have nothing else to choose.
    if (noStaffWork && !destinations.enrollment && !destinations.restorations && destinations.programs.length === 1) {
      return res.redirect(303, `/provider/programs/${destinations.programs[0].id}`);
    }
    res.render("professional/workspace", {
      pageTitle: "Professional workspace", ...professionalSessionView(session, token), isDemo: auth.isDemo, destinations,
      roleLabels: [...new Set(session.assignments.map(({ permissionGroup }) => roles[permissionGroup] ?? permissionGroup))],
    });
  });

  function sessionAction(action) {
    return async (req, res) => {
      const token = sessionToken(req);
      if (!token || !sameSecret(req.body?.csrf, actionToken(`professional-${action}`, token))) {
        return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
      }
      if (action === "continue") {
        await auth.continueSession(token);
        return res.redirect(303, "/professional");
      }
      await auth.signOut(token);
      await auth.cancelChallenge(challengeToken(req));
      res.clearCookie(cookies.session, cookies.options);
      res.clearCookie(cookies.challenge, cookies.options);
      return res.redirect(303, "/professional/signed-out");
    };
  }
  router.post("/continue", form, sessionAction("continue"));
  router.post("/sign-out", form, sessionAction("sign-out"));
  router.get("/signed-out", async (req, res) => {
    if (await auth.readSession(sessionToken(req))) return res.redirect(303, "/professional");
    return renderSignIn(req, res, { notice: "You've signed out." });
  });
  return router;
}
