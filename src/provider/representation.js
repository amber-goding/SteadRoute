// Shared eligibility checks for provider authority (PRD sections 3 and 8).
//
// "Active verified representation" is one rule used everywhere a provider scope is judged: the provider
// workspace, colleague management, and (when those workflows arrive) every provider interaction. A provider
// assignment counts only when ALL of these hold at the moment of the check:
//   - the assignment is ACTIVE (not suspended, revoked or pending) and inside its effective dates;
//   - it was granted through the verification workflow: an attributable grant that records its verification
//     reference. Account creation, email verification and an accepted invitation alone never create one;
//   - the holder is an ACTIVE, email-verified, activated professional account;
//   - the organization the scope belongs to is ACTIVE.
// A program's REPRESENTATIVES are the accounts holding such an assignment, in any provider role (manager, listing
// editor or intake staff), whose scope covers the program (a program-scoped row for it, or an organization-scoped
// row for its organization). Each was independently verified, so an active verified editor or intake
// representative does not stop being one because the last manager was suspended. Representation is only an
// eligibility fact: it grants no permission, and each role keeps its own separate permissions.
//
// Losing the last representative pauses provider interactions only. It never changes research listings,
// their visibility, the freshness clock or substantive holds, and it grants nothing to anyone.

export const PROVIDER_ROLES = Object.freeze(["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"]);

export const PROVIDER_ROLE_LABELS = Object.freeze({
  PROVIDER_MANAGER: "Provider manager", LISTING_EDITOR: "Listing editor", INTAKE_STAFF: "Intake staff",
});

// A Prisma `where` for AccessAssignment rows that are current, verified provider authority at `now`.
export function currentProviderAssignment(now) {
  return {
    permissionGroup: { in: PROVIDER_ROLES },
    status: "ACTIVE",
    grantedAt: { lte: now },
    grantedById: { not: null },
    verificationReference: { not: null },
    AND: [
      { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
      { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
      { OR: [
        { scopeType: "ORGANIZATION", organization: { status: "ACTIVE" } },
        { scopeType: "PROGRAM", program: { organization: { status: "ACTIVE" } } },
      ] },
    ],
    account: { category: "PROFESSIONAL", status: "ACTIVE", emailVerifiedAt: { lte: now }, activatedAt: { lte: now } },
  };
}

// An assignment scope covers a program when it is that program, or the program's whole organization.
export function coversProgram(grant, program) {
  return (grant.scopeType === "PROGRAM" && grant.programId === program.id) ||
    (grant.scopeType === "ORGANIZATION" && grant.organizationId === program.organizationId);
}

// Whether `grant` (the actor's) covers everything the `target` assignment covers. A program-scoped manager
// cannot act on an organization-wide assignment; an organization-scoped manager covers the organization's
// own rows and its programs' rows.
export function coversScope(grant, target, programOrganizationId) {
  if (grant.scopeType === "ORGANIZATION") {
    return grant.organizationId === (target.scopeType === "ORGANIZATION" ? target.organizationId : programOrganizationId);
  }
  return grant.scopeType === "PROGRAM" && target.scopeType === "PROGRAM" && grant.programId === target.programId;
}

// The caller's current, verified provider assignments with the organization they belong to, read inside the
// caller's transaction so it reflects the state the caller is deciding on.
export async function providerGrants(tx, accountId, now) {
  const rows = await tx.accessAssignment.findMany({
    where: { ...currentProviderAssignment(now), accountId },
    select: { id: true, permissionGroup: true, scopeType: true, organizationId: true, programId: true },
    orderBy: { id: "asc" },
  });
  return rows;
}

// Active verified representatives of one program: one entry per account that holds a current, verified provider
// assignment (any provider role) covering the program, with the roles it holds there. Representation says only
// that a verified person acts for the program; each role's permissions stay separate and are never widened here.
export async function programRepresentatives(tx, program, now) {
  const rows = await tx.accessAssignment.findMany({
    where: {
      ...currentProviderAssignment(now),
      OR: [
        { scopeType: "PROGRAM", programId: program.id },
        { scopeType: "ORGANIZATION", organizationId: program.organizationId },
      ],
    },
    select: { accountId: true, permissionGroup: true },
    orderBy: [{ accountId: "asc" }, { permissionGroup: "asc" }],
  });
  const byAccount = new Map();
  for (const row of rows) byAccount.set(row.accountId, [...(byAccount.get(row.accountId) ?? []), row.permissionGroup]);
  return [...byAccount].map(([accountId, roles]) => ({ accountId, roles }));
}

export const PARTICIPATION_BLOCKERS = Object.freeze({
  "no-representative": "No active verified representative remains for this program.",
  "not-participating": "The listing is not set up to participate.",
  "participation-paused": "Participation is paused.",
});

// Whether provider interactions (inquiries, applications, offers, communications) are available for one
// program-location right now. This is a derived answer, computed from current state at the action, so
// restoring a representative reopens it without a separate step and nothing can drift out of date. It reads
// no listing content and changes nothing: research visibility, freshness and holds are untouched.
export async function providerInteractions(tx, programLocationId, now) {
  const location = await tx.programLocation.findUnique({
    where: { id: programLocationId },
    select: { id: true, participationStatus: true, program: { select: { id: true, organizationId: true } } },
  });
  if (!location) return null;
  const representatives = await programRepresentatives(tx, location.program, now);
  const blockers = [];
  if (!representatives.length) blockers.push("no-representative");
  if (location.participationStatus === "RESEARCH_ONLY") blockers.push("not-participating");
  if (location.participationStatus === "PAUSED") blockers.push("participation-paused");
  return { available: blockers.length === 0, representatives: representatives.length, blockers };
}
