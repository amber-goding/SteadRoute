import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../provider/workspaces.js";
import { BASES, DRAFT_FIELDS, FORM_FIELDS, LIMITS, PERIODS, STATES, describeStrings, echoStrings, typedDifferences } from "../provider/listing-draft.js";
import { professionalCookies, professionalSessionView } from "./professional.js";

// Six fields at most (token, reason, confirmation, version) plus room for a spoofed field, which is ignored.
const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 6 });
// A listing draft form: the token, the draft ID and revision, the conflict confirmation and twelve fields, with room for
// a spoofed field (ignored). The overview alone can reach 2,000 characters.
const draftForm = express.urlencoded({ extended: false, limit: "40kb", parameterLimit: 26 });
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

  // Listing drafts: one open draft per program-location, edited by listing editors only. The URL names a
  // candidate program and location; the service re-checks authority on every read and every save.
  const draftView = (req, res, extra = {}) => render(req, res, "provider/draft", async (token) => {
    const { programId, locationId } = req.params;
    const data = await workspaces.draft(token, programId, locationId);
    const typed = extra.typed ?? null;
    const differs = typed && data.values ? typedDifferences(data.values, typed) : [];
    return {
      pageTitle: "Listing draft", programId, locationId, ...data, typed,
      // The comparison appears after a stale save, and again if the confirmation to replace it was left unticked.
      conflicts: extra.problem?.kind === "changed" || extra.resolving ? differs.map((key) => ({
        key, label: DRAFT_FIELDS[key], saved: describeStrings(key, data.values), yours: describeStrings(key, typed),
      })) : [],
      options: { STATES, PERIODS, BASES, LIMITS, FORM_FIELDS },
    };
  }, extra);
  router.get("/programs/:programId/listing/:locationId/draft", (req, res) => draftView(req, res));

  // Starting and saving need a live session and a form token bound to that session, the action and the location.
  async function draftAction(req, res, action, perform, notice) {
    const token = sessionToken(req);
    const { locationId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, actionToken(`provider-${action}-${locationId}`, token))) throw notAvailable();
    try {
      const result = await perform(token);
      return await draftView(req, res, { notice: notice(result) });
    } catch (error) {
      if (!(error instanceof StaffProblem) || !["invalid", "changed"].includes(error.kind)) throw error;
      return draftView(req, res, { status: error.kind === "invalid" ? 400 : 409, problem: error, typed: action === "draft-save" ? echoStrings(req.body) : null, resolving: req.body?.resolving === "1" });
    }
  }
  router.post("/programs/:programId/listing/:locationId/draft/start", form, (req, res) => draftAction(req, res, "draft-start",
    (token) => workspaces.startDraft({ token, programId: req.params.programId, locationId: req.params.locationId }),
    (result) => `Draft ${result.number} started from the published listing. Participants still see the published version.`));
  router.post("/programs/:programId/listing/:locationId/draft/save", draftForm, (req, res) => draftAction(req, res, "draft-save",
    (token) => workspaces.saveDraft({
      token, programId: req.params.programId, locationId: req.params.locationId,
      draftId: typeof req.body.draftId === "string" ? req.body.draftId : "",
      revision: typeof req.body.revision === "string" ? req.body.revision : "", body: req.body, resolving: req.body.resolving === "1",
    }),
    (result) => (result.unchanged ? "Nothing was saved because nothing changed." : `Draft saved. Changed: ${result.groups.join(", ")}. It is not published, and participants still see the published version.`)));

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
