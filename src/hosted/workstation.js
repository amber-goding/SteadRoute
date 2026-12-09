// The hosted fictional demonstration's DOC workstation grant (deployment plan H3; PRD section 5 hosted amendment, AC09).
//
// The DOC address is publicly reachable, so the address alone authorizes nothing. Before the talk, the presenter
// authorizes ONE dedicated browser by posting the DOC service's setup secret (HOSTED_DEMO_WORKSTATION_SECRET) to
// /workstation/authorize. The server stores a short-lived grant (only the SHA-256 digest of an opaque random value) and
// gives the browser that value in a Secure, HttpOnly, SameSite=Strict, host-only __Host- cookie. Authorizing a browser
// replaces any earlier grant, so at most one browser is authorized at a time. /workstation/revoke (same secret) deletes
// every grant, which also ends every staff session started under it (database cascade).
//
// Every DOC staff route (sign-in included) requires this browser's current grant, and a staff session counts only in
// the browser whose grant it was started under, and only while that grant is current: checked here on each request and
// again inside each staff service transaction (src/auth/professional-actor.js). The grant grants no role; staff still
// sign in with their own passwords under their current facility authority.
//
// What this shows and does not show: a presenter-authorized browser context in a simulation. It is not device identity,
// an onsite network control or DOC approval of anything. The secret and grant values never appear in a URL, a log line
// or a page; the request log records the path only.
import express, { Router } from "express";
import { readCookie } from "../auth/browser-tokens.js";
import { isToken, newToken, sameSecret, tokenDigest } from "../auth/secrets.js";
import { clientIp } from "../client-ip.js";

// Two hours: long enough to authorize offscreen, rehearse and present; short enough that a forgotten browser stops
// working the same afternoon. A staff session started under a grant ends when the grant ends, whatever its own
// 15-minute idle and 8-hour absolute limits would allow. Re-authorizing issues a fresh two-hour grant.
export const WORKSTATION_GRANT_MS = 2 * 60 * 60_000;
// Authorization and revocation attempts share one allowance per network address: 10 per 15-minute window, counted
// before the secret is compared. Behind a hosting proxy every visitor shares the proxy's address (src/client-ip.js).
export const WORKSTATION_ATTEMPT_LIMIT = 10;
export const WORKSTATION_ATTEMPT_WINDOW_MS = 15 * 60_000;
export const WORKSTATION_COOKIE = "__Host-steadroute-doc-workstation";

const form = express.urlencoded({ extended: false, limit: "1kb", parameterLimit: 2 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const formatTime = (value) => `${when.format(value)} MST`;

export function createWorkstationGrants({ db, secret, consumeAttempt, logger, clock = () => new Date(), lifetimeMs = WORKSTATION_GRANT_MS }) {
  if (!db || typeof consumeAttempt !== "function" || !logger) throw new Error("Workstation grants need the database, the attempt limiter and a logger.");
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Workstation grants need the DOC setup secret.");
  if (!Number.isInteger(lifetimeMs) || lifetimeMs <= 0 || lifetimeMs > WORKSTATION_GRANT_MS) throw new Error("A workstation grant lasts at most two hours.");

  // Counted before the secret is compared, whatever the outcome.
  async function allowed(ip) {
    const now = clock();
    const window = new Date(Math.floor(+now / WORKSTATION_ATTEMPT_WINDOW_MS) * WORKSTATION_ATTEMPT_WINDOW_MS);
    return consumeAttempt(tokenDigest(`workstation-setup:${ip}`), window, WORKSTATION_ATTEMPT_LIMIT);
  }
  async function presenter(offered, ip, action) {
    if (!await allowed(ip)) {
      logger.warn("DOC workstation attempt limit reached", { action });
      return "limited";
    }
    if (!sameSecret(offered, secret)) {
      logger.warn("DOC workstation setup secret refused", { action });
      return "invalid";
    }
    return "ok";
  }
  // Grants change one at a time, so two authorizations cannot both leave a grant behind.
  const exclusive = (work) => db.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE hosted_workstation_grants IN SHARE ROW EXCLUSIVE MODE`;
    return work(tx);
  });

  return {
    lifetimeMs,
    async authorize({ secret: offered, ip }) {
      const status = await presenter(offered, ip, "authorize");
      if (status !== "ok") return { status };
      const token = newToken();
      const createdAt = clock();
      const expiresAt = new Date(+createdAt + lifetimeMs);
      const replaced = await exclusive(async (tx) => {
        const { count } = await tx.workstationGrant.deleteMany({});
        await tx.workstationGrant.create({ data: { tokenHash: tokenDigest(token), createdAt, expiresAt } });
        return count;
      });
      logger.info("DOC workstation grant issued", { expiresAt: expiresAt.toISOString(), replacedGrants: replaced });
      return { status: "ok", token, expiresAt };
    },
    async revoke({ secret: offered, ip }) {
      const status = await presenter(offered, ip, "revoke");
      if (status !== "ok") return { status };
      const revoked = await exclusive(async (tx) => (await tx.workstationGrant.deleteMany({})).count);
      logger.info("DOC workstation grants revoked", { revokedGrants: revoked });
      return { status: "ok", revoked };
    },
    // This browser's grant if it is current, else null.
    async current(token) {
      if (!isToken(token)) return null;
      const grant = await db.workstationGrant.findUnique({ where: { tokenHash: tokenDigest(token) } });
      return grant && grant.expiresAt > clock() ? grant : null;
    },
    // A staff session presented with a grant it was not started under (another browser's session, a main-site session
    // or a local one) is ended, so it cannot be replayed into this browser.
    async endForeignSession(grant, sessionToken) {
      if (!isToken(sessionToken)) return;
      await db.professionalSession.deleteMany({ where: { tokenHash: tokenDigest(sessionToken), OR: [
        { workstationGrantHash: null }, { workstationGrantHash: { not: grant.tokenHash } },
      ] } });
    },
  };
}

export function workstationCookieOptions(config) {
  return { path: "/", httpOnly: true, sameSite: "strict", secure: config.isProduction };
}

const refuse = (res) => res.status(403).render("errors/doc-workstation", { pageTitle: "DOC workstation required", hostedDoc: true });

// Guards every DOC staff route, sign-in included. `sessionCookie` is the DOC staff session cookie name.
export function requireWorkstation(grants, { sessionCookie }) {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const token = readCookie(req, WORKSTATION_COOKIE);
    const grant = await grants.current(token);
    if (!grant) return refuse(res);
    await grants.endForeignSession(grant, readCookie(req, sessionCookie));
    res.locals.workstationGrant = token;
    return next();
  };
}

// The DOC address's entry page: whether this browser is the authorized workstation, without revealing anything else.
export function workstationStatus(grants) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    const grant = await grants.current(readCookie(req, WORKSTATION_COOKIE));
    return res.render("hosted/doc-entry", { pageTitle: "Simulated DOC workstation entry", grants: true, authorizedUntil: grant ? formatTime(grant.expiresAt) : null });
  };
}

// The presenter's page: authorize this browser, or revoke every authorization. Both need the setup secret.
export function workstationRouter(grants, config) {
  const router = Router();
  const cookieOptions = workstationCookieOptions(config);
  const hours = grants.lifetimeMs / (60 * 60_000);
  const lifetime = Number.isInteger(hours) ? `${hours} hour${hours === 1 ? "" : "s"}` : `${grants.lifetimeMs / 60_000} minutes`;
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  async function page(req, res, { status = 200, error = null, notice = null } = {}) {
    const grant = await grants.current(readCookie(req, WORKSTATION_COOKIE));
    return res.status(status).render("hosted/workstation", {
      pageTitle: "Presenter: DOC workstation authorization", error, notice, lifetime,
      authorizedUntil: grant ? formatTime(grant.expiresAt) : null,
    });
  }
  const answer = (req, res, status) => status === "limited"
    ? page(req, res, { status: 429, error: "Too many attempts from this network. Wait 15 minutes and try again." })
    : page(req, res, { status: 401, error: "That setup secret was not accepted. Nothing changed." });

  router.get("/", (req, res) => page(req, res));
  router.post("/authorize", form, async (req, res) => {
    const result = await grants.authorize({ secret: req.body?.secret, ip: clientIp(req) });
    if (result.status !== "ok") return answer(req, res, result.status);
    res.cookie(WORKSTATION_COOKIE, result.token, { ...cookieOptions, maxAge: grants.lifetimeMs });
    return res.redirect(303, "/");
  });
  router.post("/revoke", form, async (req, res) => {
    const result = await grants.revoke({ secret: req.body?.secret, ip: clientIp(req) });
    if (result.status !== "ok") return answer(req, res, result.status);
    res.clearCookie(WORKSTATION_COOKIE, cookieOptions);
    const count = result.revoked === 1 ? "1 workstation authorization" : `${result.revoked} workstation authorizations`;
    return res.render("hosted/workstation", {
      pageTitle: "Presenter: DOC workstation authorization", error: null, lifetime, authorizedUntil: null,
      notice: `Revoked ${count}. Staff signed in under it are signed out. No browser is authorized now.`,
    });
  });
  return router;
}
