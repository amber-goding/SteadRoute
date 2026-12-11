// Shared composition of the database-backed services (deployment plan H2). One builder wires the catalog, participant
// access and saved programs, professional sign-in and enrollment, and the staff and provider/reviewer workspaces to one
// Prisma database. The standard entry, the hosted fictional demonstration (src/hosted/services.js) and the local
// professional demo (scripts/lib/professional-demo.js) all call it. It mounts nothing: src/app.js decides which routes
// each profile and surface serves. It imports no PGlite engine, fixture, seed or mailbox code.
import { createDatabaseCatalog } from "./catalog/database-catalog.js";
import { createDatabaseParticipantStore } from "./auth/database-store.js";
import { createParticipantAuth } from "./auth/participant-auth.js";
import { createParticipantEnrollment } from "./auth/participant-enrollment.js";
import { createSavedPrograms } from "./participant/saved-programs.js";
import { createInquiryDrafts } from "./participant/inquiry-drafts.js";
import { createDatabaseInquiryStore } from "./participant/inquiry-store.js";
import { createApplicationDrafts } from "./participant/application-drafts.js";
import { createDatabaseApplicationStore } from "./participant/application-store.js";
import { createProfessionalAuth } from "./auth/professional-auth.js";
import { verifiedActor } from "./auth/professional-actor.js";
import { createProfessionalDatabaseStore } from "./auth/professional-database.js";
import { createProfessionalEnrollment, webEnrollmentAuthority } from "./auth/professional-enrollment.js";
import { createStaffWorkspaces } from "./staff/workspaces.js";
import { createProviderWorkspaces } from "./provider/workspaces.js";

// No account qualifies for password-only sign-in. The staff and provider workspaces default to the local DOC
// exception when no predicate is passed, so every composition outside the local demo passes this explicitly.
export const NO_PASSWORD_ONLY = Object.freeze(() => false);

// The key of a role-and-facility enrollment choice: the role and the facility's own ID. Facility codes are unique only
// within an agency, so a code-based key could name two facilities (and the first match would win).
export const facilityChoiceKey = (role, facilityId) => role + "-" + facilityId;

// The server-owned enrollment scope choices for the given agencies, facilities and programs: platform reviewer roles,
// then supervisor and COIII per facility, then the three provider roles per program. Every key names one scope by its
// ID. A facility's label also gives its code, its agency's name and its agency's unique code, so facilities with the
// same name and code in agencies with the same display name still read differently to the person choosing.
// After the programs come the organization-wide provider roles for each organization, keyed by role and organization ID:
// an organization-wide assignment covers every program of the organization, including one its manager records later, and
// only an organization-wide manager can record a new program (src/provider/program-setup.js).
export const organizationChoiceKey = (role, organizationId) => `${role}-organization-${organizationId}`;
export function enrollmentChoices({ agencies = [], facilities, programs, organizations = [] }) {
  const agenciesById = new Map(agencies.map((agency) => [agency.id, agency]));
  const choices = [];
  for (const role of ["DESIGNATED_REVIEWER", "SENSITIVE_QUESTION_REVIEWER"]) {
    choices.push({ key: role, label: role === "DESIGNATED_REVIEWER" ? "Platform reviewer" : "Sensitive-question reviewer", role, scopeId: null, scopeType: "PLATFORM" });
  }
  for (const facility of facilities) {
    const agency = agenciesById.get(facility.agencyId);
    if (!agency?.name || !agency.code) throw new Error("Every facility choice needs its agency's name and code.");
    for (const role of ["SUPERVISOR", "COIII"]) choices.push({
      key: facilityChoiceKey(role, facility.id), role,
      label: `${role} · ${facility.name} (facility code ${facility.code}; ${agency.name}, agency code ${agency.code})`,
      scopeType: "FACILITY", scopeId: facility.id,
    });
  }
  for (const program of programs) {
    for (const role of ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"]) choices.push({
      key: role + "-" + program.id, role, label: role.replaceAll("_", " ").toLowerCase() + " · " + program.name,
      scopeType: "PROGRAM", scopeId: program.id, organizationId: program.organizationId,
    });
  }
  for (const organization of organizations) {
    for (const role of ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"]) choices.push({
      key: organizationChoiceKey(role, organization.id), role,
      label: `${role.replaceAll("_", " ").toLowerCase()} · whole organization · ${organization.legalName}`,
      scopeType: "ORGANIZATION", scopeId: organization.id, organizationId: organization.id,
    });
  }
  // A repeated key would make one scope unreachable by key. Refuse rather than let the first match win.
  if (new Set(choices.map((c) => c.key)).size !== choices.length) throw new Error("Enrollment choice keys must be unique.");
  return choices;
}

// `getClient` resolves the Prisma client (lazily in the standard entry, which may have no database). The workspaces and
// enrollment run their own transactions on a resolved client, so they are built only when `db` is given.
// `passwordOnlyAccount` is a password-only exception's account rule (PRD section 5, AC09), and `exception` names where it
// applies: "local-demo" (the default when a rule is given; only the local demo passes it) or "hosted-doc" (only the
// hosted composition of the DOC address, checked against `config`). Under "hosted-doc" every scoped service also
// requires a current workstation grant for each session. Without a rule, professional sign-in always requires the
// authenticator and every workspace refuses a password-only session. `refuseAccount` (hosted web address) refuses an
// account before any authenticator challenge. `enrollment` ({ deliver, choices, operatorId }) adds professional
// enrollment and recovery; `deliver` must store the fictional message or throw, never pretend.
export function createDatabaseServices({ getClient, db = null, clock = () => new Date(), cookies = null, logger = null, mfaKey = null, passwordOnlyAccount = null, exception = passwordOnlyAccount ? "local-demo" : null, refuseAccount = null, config = null, enrollment = null }) {
  if (typeof getClient !== "function") throw new Error("The database services need a Prisma client source (getClient).");
  if (passwordOnlyAccount !== null && typeof passwordOnlyAccount !== "function") throw new Error("passwordOnlyAccount must be a predicate.");
  if (exception !== null && !passwordOnlyAccount) throw new Error("A password-only exception needs its account rule.");
  if (passwordOnlyAccount && !mfaKey) throw new Error("The local workstation exception needs the professional sign-in key.");
  if (exception === "hosted-doc" && !(config?.isHostedDemo && config.hostedSurface === "doc")) {
    throw new Error("The hosted DOC exception applies only to the hosted fictional demonstration's DOC address.");
  }
  if (refuseAccount !== null && (typeof refuseAccount !== "function" || !mfaKey || exception !== null)) throw new Error("An account refusal needs authenticator sign-in without an exception.");
  if (enrollment && (!db || !mfaKey || typeof enrollment.deliver !== "function" || !Array.isArray(enrollment.choices))) {
    throw new Error("Professional enrollment needs a resolved database client, the professional sign-in key, a delivery function and scope choices.");
  }
  const workstationRule = passwordOnlyAccount ?? NO_PASSWORD_ONLY;
  const requireWorkstationGrant = exception === "hosted-doc";
  const catalog = createDatabaseCatalog(getClient, { clock });
  // Hosted DOC address (H6): facility staff issue participant activation and reset codes from their own signed-in
  // session, verified with this composition's DOC rules (password-only session under a current workstation grant)
  // inside the issuing transaction. No other composition issues codes from a session, and on the DOC address a caller
  // can never name the issuing staff member instead.
  const participantStore = createDatabaseParticipantStore(getClient, requireWorkstationGrant
    ? { staffActor: (client, token, now) => verifiedActor(client, token, now, workstationRule, { requireWorkstationGrant: true }) } : {});
  const participantAuth = createParticipantAuth(participantStore, { clock });
  const participantEnrollment = createParticipantEnrollment(participantStore, { clock, requireStaffSession: requireWorkstationGrant });
  const savedPrograms = cookies ? createSavedPrograms({ store: participantStore, auth: participantAuth, catalog, cookies, logger }) : null;
  // Private participant question drafts (database only; the in-memory demonstration has none).
  const inquiryDrafts = cookies ? createInquiryDrafts({ store: createDatabaseInquiryStore(getClient), auth: participantAuth, catalog, cookies, logger }) : null;
  // Private participant application drafts (database only).
  const applicationDrafts = cookies ? createApplicationDrafts({ store: createDatabaseApplicationStore(getClient), auth: participantAuth, catalog, cookies, logger }) : null;
  const authOptions = exception === "local-demo" ? { isDemo: true, passwordOnlyAccount }
    : exception === "hosted-doc" ? { passwordOnlyAccount, exception }
      : refuseAccount ? { refuseAccount } : {};
  const professionalAuth = mfaKey
    ? createProfessionalAuth(createProfessionalDatabaseStore(getClient, participantStore.consumeAttempt), { key: mfaKey, clock, ...authOptions })
    : null;
  const professionalEnrollment = enrollment
    // Authenticator recovery never applies to an account that signs in without one: the exception's accounts, or on the
    // hosted web address the DOC-only accounts it refuses (they sign in only at the DOC address, password-only).
    ? createProfessionalEnrollment({ db, deliver: enrollment.deliver, choices: enrollment.choices, operatorId: enrollment.operatorId ?? null,
      consumeAttempt: participantStore.consumeAttempt, passwordOnlyAccount: workstationRule, withoutAuthenticator: refuseAccount ?? workstationRule,
      // Hosted web address: a refused (DOC-only) account cannot act, and facility supervisor authority is not used here.
      ...(refuseAccount && { actorAuthority: webEnrollmentAuthority(refuseAccount) }),
      requireWorkstationGrant, clock })
    : null;
  const staffWorkspaces = db ? createStaffWorkspaces({ db, passwordOnlyAccount: workstationRule, requireWorkstationGrant, clock }) : null;
  const providerWorkspaces = db ? createProviderWorkspaces({ db, passwordOnlyAccount: workstationRule, requireWorkstationGrant, clock }) : null;
  return { catalog, participantStore, participantAuth, participantEnrollment, savedPrograms, inquiryDrafts, applicationDrafts, professionalAuth, professionalEnrollment, staffWorkspaces, providerWorkspaces };
}
