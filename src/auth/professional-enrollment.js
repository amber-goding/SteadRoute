import { isCommonPassword } from "./password-policy.js";
import { accountIsActive } from "./professional-auth.js";
import { verifiedActor } from "./professional-actor.js";
import { createProfessionalDatabaseStore } from "./professional-database.js";
import { hashParticipantPassword, isToken, newToken, tokenDigest, validProfessionalPassword } from "./secrets.js";

const RESET_MS = 15 * 60_000;
const INVITE_MS = 24 * 60 * 60_000;
const providerRoles = ["PROVIDER_MANAGER", "LISTING_EDITOR", "INTAKE_STAFF"];
const recoveryTypes = ["EMAIL", "FACTOR"];
const textField = (value, max) => typeof value === "string" && value.trim().length <= max ? value.trim() : "";
export const demoEmail = (input) => {
  const address = textField(input, 254).toLowerCase();
  return /^[a-z0-9]+(?:[._-][a-z0-9]+)*@fictional-demo\.example$/.test(address) ? address : "";
};
// A facility staff assignment: a facility COIII or supervisor role, which the hosted demonstration serves only at the
// DOC address (PRD section 5 hosted amendment).
export const facilityStaffAssignment = (g) => ["SUPERVISOR", "COIII"].includes(g.permissionGroup) && g.scopeType === "FACILITY";
export const demoDocAccount = (a) => a?.isFictional && a.assignments.length > 0 && a.assignments.every(facilityStaffAssignment);
// The hosted web address's enrollment authority for the signed-in actor. An account the address refuses (every current
// assignment a facility staff role) cannot act here at all, and a mixed-role account acts only with its other roles.
// Facility supervisor authority (inviting COIIIs, deciding their enrollment, recovering them) is used only at the
// authorized DOC workstation, where only DOC-only accounts sign in. Returns the actor with the assignments that count
// here, or null.
export function webEnrollmentAuthority(refuseAccount) {
  if (typeof refuseAccount !== "function") throw new Error("The web enrollment authority needs the address's account refusal.");
  return (actor) => (refuseAccount(actor) ? null : { ...actor, assignments: actor.assignments.filter((g) => !facilityStaffAssignment(g)) });
}
// Local-demo exception (PRD section 5): one exact fictional administrator, designated by the server
// when the demo starts, while every current assignment is platform administrator. The role alone,
// a second administrator or anything the browser sends never qualifies.
export function designatedDemoAdministrator(accountId) {
  return (a) => typeof accountId === "string" && a?.id === accountId && a.isFictional === true && a.category === "PROFESSIONAL" &&
    a.assignments.length > 0 && a.assignments.every((g) => g.permissionGroup === "ADMINISTRATOR" && g.scopeType === "PLATFORM");
}
export function passwordOnlyDemoAccounts({ administratorId } = {}) {
  const administrator = designatedDemoAdministrator(administratorId);
  return (a) => !!demoDocAccount(a) || administrator(a);
}

export class AccessProblem extends Error {}
function requireAccess(value, message = "This action is unavailable.") {
  if (!value) throw new AccessProblem(message);
}
function has(actor, role) { return actor?.assignments.some((g) => g.permissionGroup === role); }
function canGrant(actor, role, scopeId, organizationId) {
  if (role === "COIII") return actor?.assignments.some((g) => g.permissionGroup === "SUPERVISOR" && g.facilityId === scopeId);
  if (["SUPERVISOR", "DESIGNATED_REVIEWER", "SENSITIVE_QUESTION_REVIEWER"].includes(role)) return has(actor, "ADMINISTRATOR");
  if (role === "PROVIDER_MANAGER") return has(actor, "DESIGNATED_REVIEWER");
  if (["LISTING_EDITOR", "INTAKE_STAFF"].includes(role)) return actor?.assignments.some((g) =>
    g.permissionGroup === "PROVIDER_MANAGER" && (g.programId === scopeId || (organizationId && g.organizationId === organizationId)));
  return false;
}

// Only a controlled, fictional delivery lane is wired: the local demo's private files, or the hosted demonstration's
// presenter mailbox (src/hosted/outbox.js). `deliver` receives { id, recipient, purpose, token, createdAt, expiresAt }
// and must store the message or throw; a throw revokes the case. Scope choices are server-owned.
// `withoutAuthenticator` names the accounts that sign in with no authenticator, so authenticator recovery never applies
// to them. It defaults to the password-only rule; the hosted web address passes its DOC-only refusal.
// `actorAuthority` gives the signed-in actor's assignments that count on this address, or null when the account may not
// act here (the hosted web address passes webEnrollmentAuthority). It is applied inside every management read and
// mutation's transaction, after the session is re-verified, so a role that ends mid-session stops counting at once.
// The default counts every current assignment: the local demo, and the hosted DOC address, where only DOC-only accounts
// hold sessions. It never narrows an inviter or recorded reviewer re-checked later (principal): their own current
// authority decides, wherever the link is redeemed.
export function createProfessionalEnrollment({ db, choices, deliver, consumeAttempt, operatorId, passwordOnlyAccount, withoutAuthenticator = passwordOnlyAccount, actorAuthority = (actor) => actor, requireWorkstationGrant = false, clock = () => new Date() }) {
  if (typeof passwordOnlyAccount !== "function") throw new Error("Professional enrollment needs the composition's password-only rule.");
  if (typeof withoutAuthenticator !== "function") throw new Error("Professional enrollment needs the rule for accounts without an authenticator.");
  if (typeof actorAuthority !== "function") throw new Error("Professional enrollment needs the address's actor authority rule.");
  async function atomic(work) {
    for (let attempt = 0; ; attempt++) {
      try { return await db.$transaction(work, { isolationLevel: "Serializable" }); }
      catch (error) {
        if (error.code === "P2034" && attempt < 2) continue;
        if (["P2034", "P2002"].includes(error.code)) throw new AccessProblem("The request changed. Check its current status.");
        throw error;
      }
    }
  }
  const choose = (row) => choices.find((c) => c.role === row.permissionGroup && c.scopeId === row.scopeId);
  // The actor's current authority, with the assignments that count on this address (actorAuthority), to grant this
  // invitation's role and scope. Owning an invitation (being its inviter) is never enough on its own.
  const grantsInvitation = (actor, row) => {
    const c = choose(row);
    return !!c && canGrant(actor, c.role, c.scopeId, c.organizationId);
  };
  const identity = (tx, email, now) => createProfessionalDatabaseStore(async () => tx).findAccount(email, now);
  async function availableForEnrollment(tx, recipient) {
    const existing = await tx.account.findUnique({ where: { organizationalEmail: recipient },
      include: { _count: { select: { accessAssignments: true, enrollmentSubject: { where: { status: { in: ["REVIEW", "SECOND", "VERIFIED"] } } } } } } });
    if (!existing) return true;
    return existing.isFictional && existing.category === "PROFESSIONAL" && existing.status === "PENDING" &&
      !existing._count.accessAssignments && !existing._count.enrollmentSubject;
  }
  async function actorFor(tx, token, now) {
    const verified = await verifiedActor(tx, token, now, passwordOnlyAccount, { requireWorkstationGrant });
    const actor = verified ? actorAuthority(verified) : null;
    requireAccess(actor);
    return actor;
  }
  function canRecover(actor, subject) {
    if (!subject?.assignments.length || actor.id === subject.id) return false;
    return subject.assignments.every((g) => {
      if (g.permissionGroup === "ADMINISTRATOR") return actor.id === operatorId && has(actor, "ADMINISTRATOR");
      if (providerRoles.includes(g.permissionGroup)) return has(actor, "DESIGNATED_REVIEWER");
      return canGrant(actor, g.permissionGroup, g.facilityId);
    });
  }
  async function principal(tx, id, now) {
    if (!id) return null;
    const row = await tx.account.findUnique({ where: { id } });
    if (!row?.isFictional || row.category !== "PROFESSIONAL" || row.status !== "ACTIVE") return null;
    return identity(tx, row.organizationalEmail, now);
  }
  async function allowed(actor, row, tx, now) {
    if (actor.id === row.subjectId) return false;
    if (recoveryTypes.includes(row.purpose)) return canRecover(actor, await principal(tx, row.subjectId, now));
    const c = choose(row);
    if (!c) return false;
    if (providerRoles.includes(c.role) && row.status !== "VERIFIED") return has(actor, "DESIGNATED_REVIEWER");
    return canGrant(actor, c.role, c.scopeId, c.organizationId);
  }
  async function limit(ip, email, kind) {
    const window = new Date(Math.floor(+clock() / RESET_MS) * RESET_MS);
    return await consumeAttempt(tokenDigest("access-network:" + kind + ":" + ip), window, 48) &&
      await consumeAttempt(tokenDigest("access-email:" + kind + ":" + email), window, 8);
  }
  async function issue(tx, data, lifetime, now) {
    const token = newToken();
    const row = await tx.professionalAccessCase.create({ data: {
      ...data, status: "ISSUED", tokenHash: tokenDigest(token), expiresAt: new Date(+now + lifetime), createdAt: now,
    } });
    return { id: row.id, recipient: row.recipient, purpose: row.purpose, token, createdAt: row.createdAt, expiresAt: row.expiresAt };
  }
  async function send(message) {
    if (!message) return;
    try { await deliver(message); } catch {
      await db.professionalAccessCase.updateMany({ where: { id: message.id, status: "ISSUED" }, data: { status: "REVOKED", tokenHash: null } });
      throw new AccessProblem("The fictional message could not be stored, so its link was cancelled. Request a new one.");
    }
  }
  async function enrollment({ session, email, name, choice, ip }) {
    const recipient = demoEmail(email);
    const displayName = textField(name, 200);
    const c = choices.find((item) => item.key === choice);
    requireAccess(recipient && displayName && c, "Choose a listed role and use a fictional organizational address.");
    requireAccess(await limit(ip, recipient, "enroll"), "Please try again later.");
    const message = await atomic(async (tx) => {
      const now = clock();
      const actor = session ? await actorFor(tx, session, now) : null;
      requireAccess(actor ? canGrant(actor, c.role, c.scopeId, c.organizationId) : providerRoles.includes(c.role));
      if (!await availableForEnrollment(tx, recipient)) return null;
      const purpose = actor ? "INVITE" : "REGISTER";
      // A public request cannot cancel someone else's controlled invitation.
      await tx.professionalAccessCase.updateMany({ where: { recipient, purpose, status: "ISSUED", inviterId: actor?.id ?? null },
        data: { status: "REVOKED", tokenHash: null } });
      return issue(tx, { recipient, displayName, purpose, permissionGroup: c.role, scopeId: c.scopeId, inviterId: actor?.id }, INVITE_MS, now);
    });
    await send(message);
  }
  async function reset({ email, ip }) {
    const recipient = demoEmail(email);
    if (!await limit(ip, recipient, "reset") || !recipient) return;
    const message = await atomic(async (tx) => {
      const now = clock();
      const a = await identity(tx, recipient, now);
      if (!a?.isFictional || !accountIsActive(a, now)) return null;
      if (await tx.professionalAccessCase.count({ where: { subjectId: a.id, purpose: "FACTOR", status: "ISSUED" } })) return null;
      await tx.professionalAccessCase.updateMany({ where: { subjectId: a.id, purpose: "RESET", status: "ISSUED" }, data: { status: "REVOKED", tokenHash: null } });
      return issue(tx, { recipient, displayName: a.displayName, subjectId: a.id, revision: a.credential.revision, purpose: "RESET" }, RESET_MS, now);
    });
    await send(message);
  }
  async function recover({ session, email, replacement, purpose, evidence, contact }) {
    requireAccess(recoveryTypes.includes(purpose));
    const message = await atomic(async (tx) => {
      const now = clock();
      const actor = await actorFor(tx, session, now);
      const a = await identity(tx, demoEmail(email), now);
      requireAccess(a?.isFictional && accountIsActive(a, now) && canRecover(actor, a));
      const proof = textField(evidence, 500);
      const authorityContact = textField(contact, 254);
      requireAccess(proof && authorityContact, "Record the verification evidence and the independent verification contact.");
      const recipient = purpose === "EMAIL" ? demoEmail(replacement) : demoEmail(email);
      requireAccess(recipient && (purpose !== "FACTOR" || !withoutAuthenticator(a)) &&
        (purpose !== "EMAIL" || !await tx.account.findUnique({ where: { organizationalEmail: recipient } })));
      await tx.professionalAccessCase.updateMany({ where: { subjectId: a.id, purpose: { in: [...recoveryTypes, "RESET"] }, status: "ISSUED" },
        data: { tokenHash: null, status: "REVOKED" } });
      let revision = a.credential.revision;
      if (purpose === "FACTOR") {
        // Lock sign-in until the recovered person claims the verified mailbox proof.
        // No one knows the replacement hash's random temporary password.
        revision++;
        await tx.professionalCredential.update({ where: { accountId: a.id }, data: { revision,
          passwordHash: await hashParticipantPassword(newToken()), confirmedAt: null, authenticatorCiphertext: null, lastTotpStep: null } });
        await tx.professionalChallenge.deleteMany({ where: { accountId: a.id } });
        await tx.professionalSession.deleteMany({ where: { accountId: a.id } });
        await tx.professionalRecoveryCode.deleteMany({ where: { accountId: a.id } });
      }
      return issue(tx, { recipient, displayName: a.displayName, subjectId: a.id, revision, purpose,
        reviewerId: actor.id, reviewedAt: now, evidence: proof, authorityContact }, RESET_MS, now);
    });
    await send(message);
  }
  async function redeem({ token, password, confirmation, ip }) {
    requireAccess(await limit(ip, isToken(token) ? tokenDigest(token) : "invalid", "redeem") && isToken(token));
    requireAccess(validProfessionalPassword(password) && password === confirmation && !isCommonPassword(password),
      "Enter the same uncommon passphrase of 12 to 64 characters in both fields.");
    const hash = tokenDigest(token);
    requireAccess(await db.professionalAccessCase.findUnique({ where: { tokenHash: hash }, select: { id: true } }));
    const passwordHash = await hashParticipantPassword(password);
    return atomic(async (tx) => {
      const now = clock();
      const row = await tx.professionalAccessCase.findUnique({ where: { tokenHash: hash } });
      requireAccess(row?.status === "ISSUED" && row.expiresAt > now, "This link is unavailable or expired.");
      let subjectId = row.subjectId;
      const pending = ["INVITE", "REGISTER"].includes(row.purpose);
      if (pending) {
        const c = choose(row);
        requireAccess(c && (!row.inviterId || canGrant(await principal(tx, row.inviterId, now), c.role, c.scopeId, c.organizationId)));
        requireAccess(await availableForEnrollment(tx, row.recipient));
        const account = await tx.account.upsert({ where: { organizationalEmail: row.recipient },
          create: { category: "PROFESSIONAL", displayName: row.displayName, organizationalEmail: row.recipient,
            emailVerifiedAt: now, status: "PENDING", isFictional: true, professionalCredential: { create: { passwordHash } } },
          update: { displayName: row.displayName, emailVerifiedAt: now, professionalCredential: {
            upsert: { create: { passwordHash }, update: { passwordHash, revision: { increment: 1 } } } } } });
        subjectId = account.id;
      } else {
        const a = await principal(tx, subjectId, now);
        requireAccess(accountIsActive(a, now) && a.credential.revision === row.revision);
        if (recoveryTypes.includes(row.purpose)) {
          const reviewer = await principal(tx, row.reviewerId, now);
          requireAccess(reviewer && canRecover(reviewer, a));
        }
        if (row.purpose === "EMAIL") {
          requireAccess(!await tx.account.findUnique({ where: { organizationalEmail: row.recipient } }));
          await tx.account.update({ where: { id: subjectId }, data: { organizationalEmail: row.recipient, emailVerifiedAt: now } });
        }
        const change = { passwordHash, revision: { increment: 1 } };
        if (row.purpose === "FACTOR") {
          Object.assign(change, { authenticatorCiphertext: null, confirmedAt: null, lastTotpStep: null });
          await tx.professionalRecoveryCode.deleteMany({ where: { accountId: subjectId } });
        }
        await tx.professionalCredential.update({ where: { accountId: subjectId }, data: change });
        await tx.professionalSession.deleteMany({ where: { accountId: subjectId } });
        await tx.professionalChallenge.deleteMany({ where: { accountId: subjectId } });
        await tx.professionalAccessCase.updateMany({ where: { subjectId, status: "ISSUED", id: { not: row.id } }, data: { tokenHash: null, status: "REVOKED" } });
      }
      await tx.professionalAccessCase.update({ where: { id: row.id }, data: { tokenHash: null, acceptedAt: now, subjectId, status: pending ? "REVIEW" : "DONE" } });
      return pending;
    });
  }
  async function list(session) {
    return atomic(async (tx) => {
      const now = clock();
      const actor = await actorFor(tx, session, now);
      const rows = await tx.professionalAccessCase.findMany({ where: { purpose: { in: ["INVITE", "REGISTER"] },
        OR: [{ status: { in: ["REVIEW", "SECOND", "VERIFIED"] } }, { status: "ISSUED", inviterId: actor.id, expiresAt: { gt: now } }] },
        omit: { tokenHash: true }, orderBy: { createdAt: "desc" } });
      const cases = [];
      for (const row of rows) {
        if (row.status === "ISSUED") {
          if (row.inviterId === actor.id && row.expiresAt > now && grantsInvitation(actor, row)) cases.push(row);
        } else if (await allowed(actor, row, tx, now) && !(row.status === "SECOND" && row.reviewerId === actor.id)) cases.push(row);
      }
      return { cases: cases.map((row) => ({ ...row, choiceLabel: choose(row)?.label, provider: providerRoles.includes(row.permissionGroup) })),
        invitations: choices.filter((c) => canGrant(actor, c.role, c.scopeId, c.organizationId)),
        canRecover: actor.assignments.some((g) => ["ADMINISTRATOR", "SUPERVISOR", "DESIGNATED_REVIEWER"].includes(g.permissionGroup)) };
    });
  }
  async function review({ session, id, decision, evidence, contact, exception }) {
    requireAccess(typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id));
    await atomic(async (tx) => {
      const now = clock();
      const actor = await actorFor(tx, session, now);
      const row = await tx.professionalAccessCase.findUnique({ where: { id } });
      requireAccess(row);
      if (decision === "revoke") {
        requireAccess(row.inviterId === actor.id && ["ISSUED", "REVIEW", "VERIFIED", "SECOND"].includes(row.status) && grantsInvitation(actor, row));
        await tx.professionalAccessCase.update({ where: { id }, data: { status: "REVOKED", tokenHash: null } });
        return;
      }
      requireAccess(["REVIEW", "SECOND", "VERIFIED"].includes(row.status) && await allowed(actor, row, tx, now));
      const c = choose(row);
      const target = await tx.account.findUnique({ where: { id: row.subjectId }, include: { accessAssignments: true } });
      requireAccess(target?.isFictional && target.status === "PENDING" && target.emailVerifiedAt && !target.accessAssignments.length);
      if (decision === "reject") {
        requireAccess(row.status !== "SECOND" || actor.id !== row.reviewerId);
        await tx.professionalAccessCase.update({ where: { id }, data: { status: "DECLINED",
          ...(row.status === "SECOND" ? { secondReviewerId: actor.id, secondReviewedAt: now } : { reviewerId: actor.id, reviewedAt: now }) } });
        return;
      }
      if (c.scopeType === "FACILITY") requireAccess(await tx.facility.count({ where: { id: c.scopeId, status: "ACTIVE", agency: { status: "ACTIVE" } } }));
      if (c.scopeType === "PROGRAM") requireAccess(await tx.program.count({ where: { id: c.scopeId, organizationId: c.organizationId, organization: { status: "ACTIVE" } } }));
      if (c.scopeType === "ORGANIZATION") requireAccess(await tx.organization.count({ where: { id: c.scopeId, status: "ACTIVE", isFictional: true } }));
      if (row.inviterId) requireAccess(canGrant(await principal(tx, row.inviterId, now), c.role, c.scopeId, c.organizationId));
      const provider = providerRoles.includes(c.role);
      const updates = {};
      if (row.status === "SECOND") {
        requireAccess(actor.id !== row.reviewerId && decision === "approve");
        requireAccess(has(await principal(tx, row.reviewerId, now), "DESIGNATED_REVIEWER"));
        updates.secondReviewerId = actor.id;
        updates.secondReviewedAt = now;
      } else if (row.status === "REVIEW") {
        updates.evidence = textField(evidence, 500);
        updates.authorityContact = textField(contact, 254);
        requireAccess(updates.evidence && updates.authorityContact, "Record both the verification evidence and the independent authority contact.");
        Object.assign(updates, { reviewerId: actor.id, reviewedAt: now });
        if (decision === "exception") {
          updates.exceptionReason = textField(exception, 500);
          requireAccess(provider && updates.exceptionReason);
          await tx.professionalAccessCase.update({ where: { id }, data: { ...updates, status: "SECOND" } });
          return;
        }
      }
      requireAccess(decision === "approve");
      if (provider && c.role !== "PROVIDER_MANAGER" && row.status !== "VERIFIED") {
        await tx.professionalAccessCase.update({ where: { id }, data: { ...updates, status: "VERIFIED" } });
        return;
      }
      if (row.status === "VERIFIED") {
        requireAccess(has(await principal(tx, row.reviewerId, now), "DESIGNATED_REVIEWER"));
        if (row.exceptionReason) requireAccess(has(await principal(tx, row.secondReviewerId, now), "DESIGNATED_REVIEWER"));
      }
      const grant = { accountId: target.id, permissionGroup: c.role, scopeType: c.scopeType,
        grantedById: actor.id, grantedAt: now, grantSource: "ACCOUNT", status: "ACTIVE", verificationReference: row.id };
      if (c.scopeType === "PROGRAM") grant.programId = c.scopeId;
      if (c.scopeType === "ORGANIZATION") grant.organizationId = c.scopeId;
      if (c.scopeType === "FACILITY") grant.facilityId = c.scopeId;
      await tx.accessAssignment.create({ data: grant });
      await tx.account.update({ where: { id: target.id }, data: { status: "ACTIVE", activatedAt: now } });
      await tx.professionalAccessCase.update({ where: { id }, data: { ...updates, status: "DONE" } });
    });
  }
  return { enrollment, reset, recover, redeem, list, review, choices: choices.filter((c) => providerRoles.includes(c.role)) };
}
