import express, { Router } from "express";
import { newToken, sameSecret } from "../auth/secrets.js";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { WARNING_MS } from "../auth/participant-auth.js";

const readForm = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const readAccessForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 5 });
const signInUrl = (id) => `/participant/sign-in/${id}`;

export function participantRouter(auth, config, enrollment) {
  const router = Router();
  const prefix = config.isProduction ? "__Host-" : "";
  const sessionCookie = `${prefix}steadroute-participant`;
  const loginCookie = `${prefix}steadroute-participant-login`;
  const cookieOptions = { httpOnly: true, secure: config.isProduction, sameSite: "strict", path: config.isProduction ? "/" : "/participant" };
  const sessionToken = (req) => readCookie(req, sessionCookie);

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
    const result = await auth.signIn({ facility, docNumber: req.body.docNumber, password: req.body.password, ip: req.ip });
    if (result.status === "limited") {
      return renderSignIn(req, res, 429, "Too many sign-in attempts. Wait 15 minutes and try again.");
    }
    if (result.status !== "ok") {
      return renderSignIn(req, res, 401, "We couldn't sign you in. Check your facility link, DOC number and password.");
    }
    await auth.signOut(sessionToken(req));
    res.clearCookie(loginCookie, cookieOptions);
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
        const result = await enrollment.redeem({ facility, purpose, docNumber, code, password, confirmation, ip: req.ip });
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

  router.get("/", async (req, res) => {
    const token = sessionToken(req);
    const session = await auth.readSession(token);
    if (!session) {
      if (token) res.clearCookie(sessionCookie, cookieOptions);
      return renderEntry(res, {
        status: token ? 401 : 200,
        message: token ? "Your session ended. Sign in again to continue." : null,
      });
    }
    const warningMessage = session.absoluteFirst
      ? "Your session is about to end. Sign in again after it ends."
      : "Your session is about to end. Choose Continue session to stay signed in.";
    res.render("participant/workspace", {
      pageTitle: "Participant workspace", ...session, warningMs: WARNING_MS, warningMessage, isDemo: auth.isDemo,
      continueToken: actionToken("continue", token), signOutToken: actionToken("sign-out", token),
      scripts: ["/assets/js/participant-session.js"],
    });
  });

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
