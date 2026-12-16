// The hosted fictional demonstration's presenter console (deployment plan H5, D4): the only reader of the simulated
// outbox (src/hosted/outbox.js), served at /demo-presenter on the web address only, and only in the hosted profile.
//
// The presenter posts the web service's HOSTED_DEMO_PRESENTER_KEY once. Attempts are counted per network address before
// the key is compared, and the comparison is constant-time (SHA-256 digests of equal length). A match starts a 30-minute
// server-side session. The browser gets an opaque random value in a Secure, HttpOnly, SameSite=Strict, host-only __Host-
// cookie, and the database stores only its HMAC-SHA-256 under the presenter key. Signing out deletes the session;
// expiry ends it; rotating the key ends every session (their digests no longer match).
//
// The console grants nothing else. It is not a professional session, an application role or a DOC workstation grant,
// and no other route reads its cookie. Every response is no-store. The key, the cookie value and the messages' links
// and codes never appear in a URL or a log line; the request log records the path only.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { readCookie } from "../auth/browser-tokens.js";
import { isToken, newToken, tokenDigest } from "../auth/secrets.js";
import { clientIp } from "../client-ip.js";
import { OUTBOX_DOMAIN } from "./outbox.js";

export const PRESENTER_SESSION_MS = 30 * 60_000;
// Ten key attempts per network address per 15-minute window, counted before the key is compared. Behind a hosting
// proxy every visitor shares the proxy's address (src/client-ip.js), so a flood elsewhere can delay the presenter.
export const PRESENTER_ATTEMPT_LIMIT = 10;
export const PRESENTER_ATTEMPT_WINDOW_MS = 15 * 60_000;
export const PRESENTER_COOKIE = "__Host-steadroute-presenter";
const MAX_KEY_LENGTH = 512;

const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 2 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const formatTime = (value) => `${when.format(value)} MST`;

export function createPresenterMailbox({ db, key, consumeAttempt, outbox, logger, clock = () => new Date(), lifetimeMs = PRESENTER_SESSION_MS }) {
  if (!db || typeof consumeAttempt !== "function" || !outbox || !logger) throw new Error("The presenter mailbox needs the database, the attempt limiter, the outbox and a logger.");
  if (typeof key !== "string" || key.length < 32) throw new Error("The presenter mailbox needs HOSTED_DEMO_PRESENTER_KEY.");
  if (!Number.isInteger(lifetimeMs) || lifetimeMs <= 0 || lifetimeMs > PRESENTER_SESSION_MS) throw new Error("A presenter session lasts at most 30 minutes.");
  const expected = createHash("sha256").update(key).digest();
  const keyMatches = (offered) => typeof offered === "string" && offered.length <= MAX_KEY_LENGTH &&
    timingSafeEqual(createHash("sha256").update(offered).digest(), expected);
  const sessionDigest = (token) => createHmac("sha256", key).update(`steadroute-presenter-session:${token}`).digest("hex");

  return {
    lifetimeMs,
    list: () => outbox.list(),
    read: (id) => outbox.read(id),
    async signIn({ key: offered, ip }) {
      const now = clock();
      const window = new Date(Math.floor(+now / PRESENTER_ATTEMPT_WINDOW_MS) * PRESENTER_ATTEMPT_WINDOW_MS);
      if (!await consumeAttempt(tokenDigest(`presenter-key:${ip}`), window, PRESENTER_ATTEMPT_LIMIT)) {
        logger.warn("Presenter mailbox attempt limit reached");
        return { status: "limited" };
      }
      if (!keyMatches(offered)) {
        logger.warn("Presenter mailbox key refused");
        return { status: "invalid" };
      }
      const token = newToken();
      const expiresAt = new Date(+now + lifetimeMs);
      await db.$transaction([
        db.presenterSession.deleteMany({ where: { expiresAt: { lte: now } } }),
        db.presenterSession.create({ data: { tokenHash: sessionDigest(token), createdAt: now, expiresAt } }),
      ]);
      logger.info("Presenter mailbox session started", { expiresAt: expiresAt.toISOString() });
      return { status: "ok", token, expiresAt };
    },
    // This browser's session if it is current, else null.
    async current(token) {
      if (!isToken(token)) return null;
      const session = await db.presenterSession.findUnique({ where: { tokenHash: sessionDigest(token) } });
      return session && session.expiresAt > clock() ? session : null;
    },
    async signOut(token) {
      if (!isToken(token)) return;
      await db.presenterSession.deleteMany({ where: { tokenHash: sessionDigest(token) } });
    },
  };
}

export function presenterCookieOptions() {
  // Always Secure: the hosted profile runs only with NODE_ENV=production behind HTTPS.
  return { path: "/", httpOnly: true, sameSite: "strict", secure: true };
}

// Mounted at /demo-presenter by src/app.js on the hosted web address only.
export function presenterRouter(mailbox, workstationOrigin = null) {
  const router = Router();
  const cookieOptions = presenterCookieOptions();
  const minutes = Math.round(mailbox.lifetimeMs / 60_000);
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const signInPage = (res, { status = 401, error = null, notice = null } = {}) => res.status(status).render("hosted/presenter-sign-in", {
    pageTitle: "Presenter mailbox", error, notice, minutes, launcher: res.locals.launcher === true,
  });
  // Runs the handler only for a current presenter session; otherwise the key form, with nothing from the mailbox.
  const withSession = (handler) => async (req, res) => {
    const session = await mailbox.current(readCookie(req, PRESENTER_COOKIE));
    if (!session) return signInPage(res);
    return handler(req, res, session);
  };

  router.get("/", (req, res) => res.redirect(303, "/demo-presenter/mailbox"));
  router.get("/workspaces", (req, res, next) => {
    res.locals.launcher = true;
    next();
  }, withSession(async (req, res) => res.render("hosted/workspaces", { pageTitle: "Workspaces", workstationOrigin })));
  router.post("/session", form, async (req, res) => {
    const result = await mailbox.signIn({ key: req.body?.key, ip: clientIp(req) });
    if (result.status === "limited") return signInPage(res, { status: 429, error: "Too many attempts from this network. Wait 15 minutes and try again." });
    if (result.status !== "ok") return signInPage(res, { error: "That presenter key was not accepted." });
    res.cookie(PRESENTER_COOKIE, result.token, { ...cookieOptions, maxAge: mailbox.lifetimeMs });
    return res.redirect(303, req.body?.destination === "workspaces" ? "/demo-presenter/workspaces" : "/demo-presenter/mailbox");
  });
  router.get("/mailbox", withSession(async (req, res, session) => res.render("hosted/mailbox", {
    pageTitle: "Presenter mailbox", messages: (await mailbox.list()).map((m) => ({ ...m, created: formatTime(m.createdAt), expires: formatTime(m.expiresAt) })),
    sessionUntil: formatTime(session.expiresAt), domain: OUTBOX_DOMAIN,
  })));
  router.get("/mailbox/:id", withSession(async (req, res, session) => {
    const message = await mailbox.read(req.params.id);
    if (!message) {
      return res.status(404).render("hosted/mailbox-message", { pageTitle: "Message not found", message: null, sessionUntil: formatTime(session.expiresAt) });
    }
    return res.render("hosted/mailbox-message", {
      pageTitle: `Simulated message: ${message.kind}`, sessionUntil: formatTime(session.expiresAt),
      message: { ...message, created: formatTime(message.createdAt), expires: formatTime(message.expiresAt) },
    });
  }));
  router.post("/sign-out", async (req, res) => {
    await mailbox.signOut(readCookie(req, PRESENTER_COOKIE));
    res.clearCookie(PRESENTER_COOKIE, cookieOptions);
    return signInPage(res, { status: 200, notice: "You've signed out of the presenter mailbox." });
  });
  return router;
}
