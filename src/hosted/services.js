// The hosted fictional demonstration's composition root (deployment plan H2, H3). Both surfaces build their services from
// the one Prisma database through the shared builder; src/app.js decides what each surface mounts. This module imports
// no PGlite engine, fixture, seed, in-memory demo store or local mailbox code.
//
// Sign-in rules per surface (PRD section 5 hosted amendment, AC09):
// - doc: the hosted DOC exception. Only a fictional account whose every current assignment is a facility COIII or
//   supervisor role signs in, with its own password and no authenticator, and only in the browser holding the
//   presenter-authorized workstation grant (src/hosted/workstation.js). Every staff service requires a password-only
//   session started under a current grant; authenticator sessions do not count here.
// - web: authenticator sign-in for providers, reviewers and administrators. A DOC-only account is refused after the
//   password check and before any authenticator challenge or session exists, and every workspace refuses a
//   password-only session.
// Enrollment and recovery messages (H5) go to the simulated outbox in the shared database (src/hosted/outbox.js),
// whichever address issued them; no email is sent. Only the web address's presenter console reads them
// (src/hosted/presenter.js), with the web service's own HOSTED_DEMO_PRESENTER_KEY. The recipient redeems the link on
// the web address; redemption sets a passphrase and never signs anyone in, approves a role or authorizes a workstation.
import { participantCookies } from "../auth/participant-cookies.js";
import { demoDocAccount } from "../auth/professional-enrollment.js";
import { createDatabaseServices, enrollmentChoices } from "../services.js";
import { createDemoOutbox } from "./outbox.js";
import { createPresenterMailbox } from "./presenter.js";
import { createWorkstationGrants } from "./workstation.js";

// Enrollment scope choices from the database's fictional agencies, facilities and programs (no fixture file is read).
// The startup guard has already refused any non-fictional record; the filter repeats that rule for the choices.
export async function readEnrollmentChoices(db) {
  const [agencies, facilities, programs, organizations] = await Promise.all([
    db.agency.findMany({ where: { isFictional: true }, select: { id: true, code: true, name: true } }),
    db.facility.findMany({ where: { isFictional: true, agency: { isFictional: true } }, select: { id: true, agencyId: true, code: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.program.findMany({ where: { organization: { isFictional: true } }, select: { id: true, name: true, organizationId: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.organization.findMany({ where: { isFictional: true }, select: { id: true, legalName: true }, orderBy: [{ legalName: "asc" }, { id: "asc" }] }),
  ]);
  return enrollmentChoices({ agencies, facilities, programs, organizations });
}

// `getClient` and `db` come from src/db.js after the hosted startup guards pass. src/server.js passes no clock, so the
// services use the real clock; tests pass their explicit, labeled fixture clock.
export async function createHostedServices({ config, getClient, db, logger, clock = () => new Date() }) {
  if (!config?.isHostedDemo) throw new Error("The hosted composition runs only in the hosted fictional demonstration profile.");
  if (!config.professionalMfaKey) throw new Error("The hosted composition needs PROFESSIONAL_MFA_KEY.");
  if (!db) throw new Error("The hosted composition needs the resolved database client.");
  if (!logger) throw new Error("The hosted composition needs a logger.");
  const doc = config.hostedSurface === "doc";
  if (!doc && config.hostedSurface !== "web") throw new Error("The hosted composition needs a known surface.");
  if (doc && !config.surfaceSecret) throw new Error("The hosted DOC address needs HOSTED_DEMO_WORKSTATION_SECRET.");
  if (!doc && !config.surfaceSecret) throw new Error("The hosted web address needs HOSTED_DEMO_PRESENTER_KEY.");
  const outbox = createDemoOutbox({ db, logger, clock });
  const services = createDatabaseServices({
    getClient, db, logger, clock, config, cookies: participantCookies(config),
    mfaKey: Buffer.from(config.professionalMfaKey, "base64url"),
    ...(doc ? { passwordOnlyAccount: demoDocAccount, exception: "hosted-doc" } : { refuseAccount: demoDocAccount }),
    enrollment: { deliver: outbox.deliver, choices: await readEnrollmentChoices(db), operatorId: null },
  });
  // Fail closed if a later edit ever routes the local exception into this composition, or swaps the surfaces' rules.
  const auth = services.professionalAuth;
  if (auth.isDemo || auth.workstationOnly || auth.mixedWorkstation) throw new Error("The hosted composition must not carry the local workstation exception.");
  if (doc ? !auth.hostedDoc || auth.refusesAccounts : auth.hostedDoc || !auth.refusesAccounts) throw new Error("The hosted sign-in rules do not match the configured surface.");
  const consumeAttempt = services.participantStore.consumeAttempt;
  const workstationGrants = doc ? createWorkstationGrants({ db, secret: config.surfaceSecret, consumeAttempt, logger, clock }) : null;
  const presenterMailbox = doc ? null : createPresenterMailbox({ db, key: config.surfaceSecret, consumeAttempt, outbox, logger, clock });
  return { ...services, workstationGrants, presenterMailbox };
}
