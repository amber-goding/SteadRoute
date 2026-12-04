import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { newToken, sameSecret } from "../auth/secrets.js";

const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const sessionCookie = "steadroute-demo-staff";
const browserCookie = "steadroute-demo-staff-form";
const options = { httpOnly: true, sameSite: "strict", path: "/demo-staff" };
const loopbackAddresses = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];

export function demoStaffRouter(staff, participantAuth, enrollment) {
  const router = Router();
  const sessionToken = (req) => readCookie(req, sessionCookie);
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!loopbackAddresses.includes(req.socket.remoteAddress) || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(req.hostname)) {
      return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
    }
    next();
  });

  function renderLogin(req, res, status = 200, error = null) {
    let token = readCookie(req, browserCookie);
    if (!token) {
      token = newToken();
      res.cookie(browserCookie, token, { ...options, maxAge: 10 * 60_000 });
    }
    return res.status(status).render("participant/demo-staff-sign-in", {
      pageTitle: "Fictional staff sign-in", csrf: actionToken("sign-in", token), error,
    });
  }

  router.get("/", async (req, res) => {
    const token = sessionToken(req);
    const actor = staff.read(token);
    if (!actor) return renderLogin(req, res);
    const facility = await participantAuth.findFacility(actor.facilityId);
    if (!facility) return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
    return renderConsole(res, token, facility);
  });
  router.post("/sign-in", form, async (req, res) => {
    const browser = readCookie(req, browserCookie);
    if (!browser || !sameSecret(req.body?.csrf, actionToken("sign-in", browser))) {
      return renderLogin(req, res, 403, "The sign-in form expired. Try again.");
    }
    const token = await staff.signIn(req.body?.password, req.ip);
    if (!token) return renderLogin(req, res, 401, "Check your demo staff passphrase or try again later.");
    staff.signOut(sessionToken(req));
    res.clearCookie(browserCookie, options);
    res.cookie(sessionCookie, token, options);
    return res.redirect(303, "/demo-staff");
  });

  function renderConsole(res, token, facility, { status = 200, error = null, result = null, purpose = null } = {}) {
    return res.status(status).render("participant/demo-staff-console", {
      pageTitle: "Fictional participant access console", facility, error, result, purpose,
      issueToken: actionToken("issue", token), signOutToken: actionToken("sign-out", token),
    });
  }

  router.post("/access-codes", form, async (req, res) => {
    const token = sessionToken(req);
    const actor = staff.read(token);
    if (!actor || !sameSecret(req.body?.csrf, actionToken("issue", token))) {
      return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
    }
    const facility = await participantAuth.findFacility(actor.facilityId);
    if (!facility) return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
    const { docNumber, purpose, identityVerified } = req.body;
    const result = await enrollment.issue({ staffId: actor.id, facility, docNumber, purpose, identityVerified: identityVerified === "yes" });
    if (result.status === "refused") {
      return renderConsole(res, token, facility, { status: 403, error: "Confirm facility identity verification and choose a code type." });
    }
    if (result.status !== "ok") {
      return renderConsole(res, token, facility, { status: 400, error: "This code type isn't available for that participant at your facility." });
    }
    return renderConsole(res, token, facility, { result, purpose });
  });

  router.post("/sign-out", form, (req, res) => {
    const token = sessionToken(req);
    if (!token || !sameSecret(req.body?.csrf, actionToken("sign-out", token))) {
      return res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
    }
    staff.signOut(token);
    res.clearCookie(sessionCookie, options);
    return res.redirect(303, "/demo-staff");
  });
  return router;
}
