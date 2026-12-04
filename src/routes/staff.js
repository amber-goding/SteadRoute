import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../staff/workspaces.js";
import { professionalCookies, professionalSessionView } from "./professional.js";

const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const formatTime = (value) => (value ? `${when.format(value)} MST` : "");

// Facility-scoped COIII and supervisor workspaces for the fictional enrollment demo. app.js mounts this
// behind the approved-workstation gate. Scope comes only from the signed-in account's current assignments:
// the URL names a candidate and the service re-checks it; form fields never name a facility or role.
export function staffRouter(auth, workspaces, config) {
  const router = Router();
  const { session: cookie } = professionalCookies(config, false, true);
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
  router.get("/queue/:facilityId", (req, res) => render(req, res, "staff/queue",
    async (token) => ({ pageTitle: "COIII facility queue", ...await workspaces.queue(token, req.params.facilityId) })));

  const coverage = (req, res, extra) => render(req, res, "staff/coverage", async (token) => ({
    pageTitle: "Facility coverage and authorizations", basePath: `/staff/coverage/${req.params.facilityId}/assignments`,
    ...await workspaces.coverage(token, req.params.facilityId),
  }), extra);
  const supervisors = (req, res, extra) => render(req, res, "staff/supervisors", async (token) => ({
    pageTitle: "Supervisor access", basePath: "/staff/supervisors/assignments", ...await workspaces.supervisors(token),
  }), extra);

  router.get("/coverage", (req, res) => choose(req, res, "coverage", "Choose a facility", "/staff/coverage"));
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
