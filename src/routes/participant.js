import express, { Router } from "express";
import { isToken, newToken, sameSecret, tokenDigest } from "../auth/secrets.js";
import { WARNING_MS } from "../auth/participant-auth.js";

const readForm = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const signInUrl = (id) => `/participant/sign-in/${id}`;

function readCookie(req, name) {
  const values = (req.headers.cookie ?? "").split(";").map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  const token = values.length === 1 ? values[0].slice(name.length + 1) : null;
  return isToken(token) ? token : null;
}

const actionToken = (action, token) => tokenDigest(`${action}:${token}`);

export function participantRouter(auth, config) {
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

  function renderSignIn(req, res, status = 200, error = null) {
    let csrf = readCookie(req, loginCookie);
    if (!csrf) {
      csrf = newToken();
      res.cookie(loginCookie, csrf, { ...cookieOptions, maxAge: 10 * 60_000 });
    }
    res.status(status).render("participant/sign-in", {
      pageTitle: error ? "Sign-in issue" : "Participant sign-in",
      csrf: actionToken(`sign-in:${res.locals.facility.id}`, csrf),
      action: signInUrl(res.locals.facility.id), isDemo: auth.isDemo, error,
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
