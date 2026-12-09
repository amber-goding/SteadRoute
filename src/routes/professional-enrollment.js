import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { newToken, sameSecret } from "../auth/secrets.js";
import { AccessProblem } from "../auth/professional-enrollment.js";
import { professionalCookiesFor, professionalSessionView } from "./professional.js";
import { clientIp } from "../client-ip.js";

const parse = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 9 });
// Professional enrollment and recovery pages. The session cookie is the one `auth` signs in with (the local demo's,
// or a hosted address's own __Host- cookie). `publicForms` adds the pages anyone may use: requesting provider access,
// a password reset and redeeming a link. The hosted DOC address serves only signed-in staff work (invite, review,
// verified recovery); its staff redeem their links on the web address. `factorRecovery` offers authenticator recovery,
// which no account at the hosted DOC address can need (none has an authenticator).
export function professionalEnrollmentRouter(service, auth, config, { publicForms = true, factorRecovery = true } = {}) {
  const router = Router();
  const { session, options } = professionalCookiesFor(config, auth);
  const browserName = `${config.isProduction ? "__Host-" : ""}steadroute-${auth.hostedDoc ? "doc-" : ""}enrollment-form`;
  const formPages = publicForms ? ["/", "/redeem", "/manage"] : ["/manage"];
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    let browser = readCookie(req, browserName);
    if (!browser && req.method === "GET" && formPages.includes(req.path)) {
      browser = newToken();
      res.cookie(browserName, browser, { ...options, maxAge: 30 * 60_000 });
    }
    res.locals.formToken = (action) => actionToken("professional-access-" + action, browser);
    res.locals.publicEnrollment = publicForms;
    res.locals.factorRecovery = factorRecovery;
    next();
  });
  function result(res, message, status = 200) {
    return res.status(status).render("professional/access-result", { pageTitle: "Account access", message });
  }
  if (publicForms) {
    router.get("/", (req, res) => res.render("professional/access", { pageTitle: "Enrollment and account recovery", choices: service.choices }));
    router.get("/redeem", (req, res) => res.render("professional/redeem", {
      pageTitle: "Use your account link", scripts: ["/assets/js/professional-link.js"],
    }));
  }
  router.get("/manage", async (req, res) => {
    const token = readCookie(req, session);
    const signedIn = await auth.readSession(token);
    if (!signedIn) throw new AccessProblem("Sign in to manage enrollment and recovery.");
    const panel = await service.list(token);
    return res.render("professional/access-manage", { pageTitle: "Manage enrollment and recovery",
      ...professionalSessionView(signedIn, token), ...panel });
  });
  function post(action, handle) {
    router.post("/" + action, parse, async (req, res) => {
      if (!readCookie(req, browserName) || !sameSecret(req.body?.csrf, res.locals.formToken(action))) {
        return result(res, "The form expired. Open it again to continue.", 403);
      }
      return handle(req, res);
    });
  }
  for (const action of publicForms ? ["register", "invite"] : ["invite"]) {
    post(action, async (req, res) => {
      const staff = action === "invite" ? readCookie(req, session) : null;
      if (action === "invite" && !staff) throw new AccessProblem();
      await service.enrollment({ email: req.body.email, name: req.body.name, choice: req.body.choice, session: staff, ip: clientIp(req) });
      return result(res, "If eligible, the recipient can find an account link in their fictional mailbox.");
    });
  }
  if (publicForms) {
    post("reset", async (req, res) => {
      await service.reset({ email: req.body.email, ip: clientIp(req) });
      return result(res, "If the address is eligible, check its fictional mailbox for a password-reset link.");
    });
    post("redeem", async (req, res) => {
      const pending = await service.redeem({ token: req.body.token, password: req.body.password, confirmation: req.body.confirmation, ip: clientIp(req) });
      return result(res, pending ? "Email verified. Your account is pending an independent review and role assignment." : "Account updated. Previous sessions ended. Sign in again.");
    });
  }
  post("review", async (req, res) => {
    await service.review({ ...req.body, session: readCookie(req, session) });
    return result(res, "Decision recorded. Return to enrollment management to see remaining work.");
  });
  post("recover", async (req, res) => {
    await service.recover({ ...req.body, session: readCookie(req, session) });
    return result(res, "Verification recorded. The recipient must confirm the link in their fictional mailbox.");
  });
  router.use((error, req, res, next) => {
    if (error instanceof AccessProblem) return result(res, error.message || "This action is unavailable.", 403);
    next(error);
  });
  return router;
}
