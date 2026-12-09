import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { cleanDocNumber } from "../auth/participant-auth.js";
import { CODE_LIFETIMES } from "../auth/participant-enrollment.js";
import { sameSecret } from "../auth/secrets.js";
import { StaffProblem } from "../staff/workspaces.js";
import { professionalCookiesFor, professionalSessionView } from "./professional.js";

// The hosted DOC address's participant access console (deployment plan H6; PRD section 4, AC03). A COIII currently
// assigned to the facility verifies a fictional participant's identity by the facility process and issues a single-use
// activation (24 hours) or password reset (15 minutes) code, shown once on this page for a staff-assisted handoff. The
// participant redeems it on the web address through the facility entry and chooses their own password there.
//
// app.js mounts this at /staff/participant-access behind the presenter-authorized workstation grant. Staff identity comes
// only from the signed-in session; the URL names a candidate facility, and the session, current COIII assignment and
// grant are re-checked when the page is read and again inside the transaction that writes the code (so a form opened
// before a suspension or revocation cannot issue one). Codes, passwords and DOC numbers travel only in POST bodies and
// this no-store page; the request log records the path, and this router logs only the code type.
const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });
const formatTime = (value) => `${when.format(value)} MST`;
const lifetime = (ms) => (ms % (60 * 60_000) === 0 ? `${ms / (60 * 60_000)} hours` : `${ms / 60_000} minutes`);
export const CODE_TYPES = Object.freeze({
  ACTIVATION: Object.freeze({ label: "Activation", choice: "Activate account", entry: "activate", entryLabel: "Activate with a staff code", lifetime: lifetime(CODE_LIFETIMES.ACTIVATION) }),
  RESET: Object.freeze({ label: "Password reset", choice: "Reset password", entry: "reset", entryLabel: "Reset with a staff code", lifetime: lifetime(CODE_LIFETIMES.RESET) }),
});
const denied = () => new StaffProblem("denied", "This workspace isn't available.");

export function participantAccessRouter(auth, workspaces, enrollment, config, logger) {
  if (!enrollment?.issuesFromSession) throw new Error("The participant access console needs code issuing from a verified staff session.");
  if (!logger) throw new Error("The participant access console needs a logger.");
  const router = Router();
  const { session: cookie } = professionalCookiesFor(config, auth);
  const sessionToken = (req) => readCookie(req, cookie);
  const formToken = (facilityId, token) => actionToken(`staff-participant-access-${facilityId}`, token);

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  async function render(req, res, access, { status = 200, problem = null, fields = {}, issued = null, typed = { docNumber: "", purpose: "" } } = {}) {
    const token = sessionToken(req);
    const session = await auth.readSession(token);
    if (!session) throw new StaffProblem("session", "Your session ended.");
    return res.status(status).render("staff/participant-access", {
      pageTitle: "Participant account access", ...access, ...professionalSessionView(session, token),
      action: `/staff/participant-access/${access.facility.id}/codes`, csrf: formToken(access.facility.id, token),
      codeTypes: CODE_TYPES, problem, fields, issued, typed,
    });
  }

  router.get("/:facilityId", async (req, res) => render(req, res, await workspaces.participantAccess(sessionToken(req), req.params.facilityId)));

  router.post("/:facilityId/codes", form, async (req, res) => {
    const token = sessionToken(req);
    const { facilityId } = req.params;
    if (!token) throw new StaffProblem("session", "Your session ended.");
    if (!sameSecret(req.body?.csrf, formToken(facilityId, token))) throw denied();
    // Authority first, so nobody without it learns anything from the form's answers.
    const access = await workspaces.participantAccess(token, facilityId);
    const { docNumber, purpose, identityVerified } = req.body;
    const fields = {};
    if (!cleanDocNumber(docNumber)) fields.docNumber = "Enter the participant's DOC number.";
    if (typeof purpose !== "string" || !Object.hasOwn(CODE_TYPES, purpose)) fields.purpose = "Choose a code type.";
    if (identityVerified !== "yes") fields.identityVerified = "Confirm that you verified the participant's identity using the facility process.";
    // After a correctable answer the entries stay on this no-store page, never in a URL. The confirmation is not kept.
    const typed = { docNumber: cleanDocNumber(docNumber), purpose: fields.purpose ? "" : purpose };
    if (Object.keys(fields).length) return render(req, res, access, { status: 400, problem: "Check the highlighted fields.", fields, typed });

    const result = await enrollment.issue({ staffSession: token, facility: access.facility, docNumber, purpose, identityVerified: true });
    if (result.status === "refused") {
      // The session or assignment changed after the page check: re-checked where the code would have been written.
      logger.warn("participant access code refused", { purpose });
      throw denied();
    }
    if (result.status !== "ok") {
      return render(req, res, access, { status: 400, problem: "This code type isn't available for that participant at this facility.", typed });
    }
    logger.info("participant access code issued", { purpose });
    await auth.continueSession(token);
    return render(req, res, access, {
      issued: { ...CODE_TYPES[purpose], code: result.code, docNumber: cleanDocNumber(docNumber), expiresAt: formatTime(result.expiresAt) },
    });
  });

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
