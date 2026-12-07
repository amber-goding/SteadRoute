import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../provider/workspaces.js";
import { professionalCookies, professionalSessionView } from "./professional.js";

// Six fields at most (token, reason, confirmation, version) plus room for a spoofed field, which is ignored.
const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 6 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/Phoenix" });
const formatTime = (value) => (value ? `${when.format(value)} MST` : "");
const formatDay = (value) => (value ? day.format(value) : "");

// Provider workspaces for the fictional enrollment demo. app.js mounts this behind the same approved
// workstation gate as the staff workspaces. Scope comes only from the signed-in account's current,
// verified provider assignments: the URL names a candidate and the service re-checks it, and form fields
// never name a program, organization or role.
export function providerRouter(auth, workspaces, config) {
  const router = Router();
  const { session: cookie } = professionalCookies(config, false, true);
  const sessionToken = (req) => readCookie(req, cookie);
  const notAvailable = () => new StaffProblem("denied", "This workspace isn't available.");

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.locals.formatTime = formatTime;
    res.locals.formatDay = formatDay;
    next();
  });

  async function render(req, res, view, load, extra = {}) {
    const token = sessionToken(req);
    const data = await load(token);
    const session = await auth.readSession(token);
    if (!session) throw new StaffProblem("session", "Your session ended.");
    return res.status(extra.status ?? 200).render(view, {
      ...data, ...professionalSessionView(session, token), ...extra,
      formToken: (action, id) => actionToken(`provider-${action}-${id}`, token),
    });
  }

  // One authorized program goes straight to it; several offer only the authorized choices.
  router.get("/", async (req, res) => {
    const destinations = await workspaces.destinations(sessionToken(req));
    if (destinations.programs.length === 1 && !destinations.restorations) return res.redirect(303, `/provider/programs/${destinations.programs[0].id}`);
    if (!destinations.programs.length && destinations.restorations) return res.redirect(303, "/provider/restorations");
    if (!destinations.programs.length) throw notAvailable();
    return render(req, res, "provider/choose", async () => ({ pageTitle: "Choose a program", ...destinations }));
  });

  const programPage = (view, method, title) => (req, res, extra) => render(req, res, view, async (token) => ({
    pageTitle: title, programId: req.params.programId, ...await workspaces[method](token, req.params.programId),
  }), extra);
  const overview = programPage("provider/overview", "overview", "Program workspace");
  const listing = programPage("provider/listing", "listing", "Listing responsibilities");
  const intake = programPage("provider/intake", "intake", "Intake responsibilities");
  const colleagues = programPage("provider/colleagues", "colleagues", "Colleague access");
  router.get("/programs/:programId", (req, res) => overview(req, res));
  router.get("/programs/:programId/listing", (req, res) => listing(req, res));
  router.get("/programs/:programId/intake", (req, res) => intake(req, res));
  router.get("/programs/:programId/colleagues", (req, res) => colleagues(req, res));

  const restorations = (req, res, extra) => render(req, res, "provider/restorations", async (token) => ({
    pageTitle: "Restore provider access", ...await workspaces.restorations(token),
  }), extra);
  router.get("/restorations", (req, res) => restorations(req, res));

  const noticeFor = (result) => result.restored
    ? `Access restored for ${result.name} (${result.role}). Their other assignments are unchanged.`
    : `Access suspended for ${result.name} (${result.role}). Their other assignments are unchanged. Only a designated reviewer can restore it.`;

  // A change needs a live session, a form token bound to that session, the action and the exact assignment,
  // and then the service re-checks everything. A refused or changed request reports it and writes nothing.
  function mutation(action, perform, show) {
    return async (req, res) => {
      const token = sessionToken(req);
      const { assignmentId } = req.params;
      if (!token) throw new StaffProblem("session", "Your session ended.");
      if (!sameSecret(req.body?.csrf, actionToken(`provider-${action}-${assignmentId}`, token))) throw notAvailable();
      try {
        const result = await perform({ token, assignmentId, req });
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
  router.post("/programs/:programId/colleagues/:assignmentId/suspend", form, mutation("suspend", ({ token, assignmentId, req }) =>
    workspaces.suspend({ token, programId: req.params.programId, assignmentId, reason: req.body.reason, version: req.body.version }), colleagues));
  router.post("/restorations/:assignmentId/restore", form, mutation("restore", ({ token, assignmentId, req }) =>
    workspaces.restore({ token, assignmentId, reason: req.body.reason, authorityConfirmed: req.body.authority === "yes", version: req.body.version }), restorations));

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
