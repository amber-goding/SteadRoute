// The hosted fictional demonstration's composition root (deployment plan H2). Both surfaces build the same services
// from the one Prisma database through the shared builder; src/app.js decides what each surface mounts. This module
// imports no PGlite engine, fixture, seed, in-memory demo store or local mailbox code.
//
// Wired here, mounted later:
// - Professional sign-in always requires the authenticator: no password-only exception exists in this composition,
//   so the staff, provider and enrollment services refuse a password-only session even if one were presented. The web
//   address keeps /professional closed until DOC-only staff are refused before any authenticator challenge, and the
//   DOC address keeps staff actions closed until the workstation grant exists (H3).
// - Enrollment has no delivery lane until the presenter mailbox exists (H5). Its delivery function refuses, so an
//   issued invitation or reset is revoked and reported as unsent; nothing pretends a message was delivered.
import { participantCookies } from "../auth/participant-cookies.js";
import { createDatabaseServices, enrollmentChoices } from "../services.js";

export const HOSTED_DELIVERY_UNAVAILABLE = "Hosted message delivery is not available until the presenter mailbox exists (deployment plan H5).";
export async function hostedDeliveryUnavailable() {
  throw new Error(HOSTED_DELIVERY_UNAVAILABLE);
}

// Enrollment scope choices from the database's fictional agencies, facilities and programs (no fixture file is read).
// The startup guard has already refused any non-fictional record; the filter repeats that rule for the choices.
export async function readEnrollmentChoices(db) {
  const [agencies, facilities, programs] = await Promise.all([
    db.agency.findMany({ where: { isFictional: true }, select: { id: true, code: true, name: true } }),
    db.facility.findMany({ where: { isFictional: true, agency: { isFictional: true } }, select: { id: true, agencyId: true, code: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.program.findMany({ where: { organization: { isFictional: true } }, select: { id: true, name: true, organizationId: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
  ]);
  return enrollmentChoices({ agencies, facilities, programs });
}

// `getClient` and `db` come from src/db.js after the hosted startup guards pass. src/server.js passes no clock, so the
// services use the real clock; tests pass their explicit, labeled fixture clock.
export async function createHostedServices({ config, getClient, db, logger, clock = () => new Date() }) {
  if (!config?.isHostedDemo) throw new Error("The hosted composition runs only in the hosted fictional demonstration profile.");
  if (!config.professionalMfaKey) throw new Error("The hosted composition needs PROFESSIONAL_MFA_KEY.");
  if (!db) throw new Error("The hosted composition needs the resolved database client.");
  const services = createDatabaseServices({
    getClient, db, logger, clock, cookies: participantCookies(config),
    mfaKey: Buffer.from(config.professionalMfaKey, "base64url"),
    enrollment: { deliver: hostedDeliveryUnavailable, choices: await readEnrollmentChoices(db), operatorId: null },
  });
  // Fail closed if a later edit ever routes the local exception into this composition.
  if (services.professionalAuth.isDemo || services.professionalAuth.workstationOnly || services.professionalAuth.mixedWorkstation) {
    throw new Error("The hosted composition must not carry the local workstation exception.");
  }
  return services;
}
