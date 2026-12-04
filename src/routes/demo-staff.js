import express, { Router } from "express";
import { actionToken, readCookie } from "../auth/browser-tokens.js";
import { DEMO_ENROLLMENT_STAFF_ID, DEMO_FACILITIES } from "../auth/demo-store.js";
import { sameSecret } from "../auth/secrets.js";
import { professionalCookies, professionalSessionView } from "./professional.js";

const form = express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 });
// Read-only examples for the capstone. No application or review is created.
const queueExamples = [
  { facilityId: DEMO_FACILITIES[0].id, title: "Application review", reference: "Saguaro example 01" },
  { facilityId: DEMO_FACILITIES[1].id, title: "Transportation follow-up", reference: "Juniper example 01" },
];

export function demoStaffRouter(auth, config, participantAuth, enrollment) {
  const router = Router();
  const { session: cookie } = professionalCookies(config, true);
  const facilityId = DEMO_FACILITIES[0].id;
  const closed = (res) => res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });

  async function requireOfficer(req, res, next) {
    const token = readCookie(req, cookie);
    const session = await auth.readSession(token);
    if (!session) return req.method === "GET" ? res.redirect(303, "/professional") : closed(res);
    if (session.accountId !== DEMO_ENROLLMENT_STAFF_ID ||
        !session.assignments.some((grant) => grant.permissionGroup === "COIII" && grant.scopeType === "FACILITY" && grant.facilityId === facilityId)) return closed(res);
    const facility = await participantAuth.findFacility(facilityId);
    if (!facility || (req.params.facilityId && req.params.facilityId !== facility.id)) return closed(res);
    res.locals.officerAccess = { token, facility, session };
    next();
  }

  function renderConsole(res, { token, session, facility }, { status = 200, error = null, result = null, purpose = null } = {}) {
    return res.status(status).render("participant/demo-staff-console", {
      pageTitle: "Fictional participant access console", facility, error, result, purpose,
      ...professionalSessionView(session, token), issueToken: actionToken("issue", token),
    });
  }

  router.get(["/staff/queue", "/staff/queue/:facilityId"], requireOfficer, (req, res) => {
    const access = res.locals.officerAccess;
    return res.render("professional/demo-queue", {
      pageTitle: "COIII queue", facility: access.facility, ...professionalSessionView(access.session, access.token),
      items: queueExamples.filter((item) => item.facilityId === access.facility.id),
    });
  });

  router.get("/demo-staff", requireOfficer, (req, res) => {
    return renderConsole(res, res.locals.officerAccess);
  });

  router.post("/demo-staff/access-codes", requireOfficer, form, async (req, res) => {
    const access = res.locals.officerAccess;
    if (!sameSecret(req.body?.csrf, actionToken("issue", access.token))) return closed(res);
    const { docNumber, purpose, identityVerified } = req.body;
    const result = await enrollment.issue({
      staffId: access.session.accountId, facility: access.facility, docNumber, purpose, identityVerified: identityVerified === "yes",
    });
    if (result.status === "refused") {
      return renderConsole(res, access, { status: 403, error: "Confirm facility identity verification and choose a code type." });
    }
    if (result.status !== "ok") {
      return renderConsole(res, access, { status: 400, error: "This code type isn't available for that participant at your facility." });
    }
    await auth.continueSession(access.token);
    const session = await auth.readSession(access.token);
    if (!session) return closed(res);
    return renderConsole(res, { ...access, session }, { result, purpose });
  });
  return router;
}
