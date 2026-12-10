import { StaffProblem, changed, idPattern, reasonText } from "../staff/common.js";
import { SELECT } from "./listing-drafts.js";

// Draft lifecycle (PRD sections 8, 9 and 23): an authorized listing editor either withdraws a submission from
// review, which returns the same draft to editing at the next revision, or discards a DRAFT, which closes it and
// releases the one-open-draft slot. Neither action publishes, reinstates, refreshes a confirmation, or touches the
// published version, participation settings or the public catalog. Both are bound to the exact draft (and, for a
// withdrawal, submission) ID and revision the confirmation page was built from, require a reason and an explicit
// confirmation, and write a lifecycle event BEFORE the status change so the database guards can require it.
//
// Every function takes the caller's transaction and an actor the workspace service already verified as a listing
// editor for the program (workspaces.js context, EDITOR), and rereads everything it decides on inside that
// transaction. Earlier submissions, evidence, review checks, decisions and the draft's own content are kept as
// written; nothing is deleted, and a discarded draft's evidence is only marked withdrawn (the existing "kept for
// history, never counted or shown" state).

export const EDITOR = "LISTING_EDITOR";
const idOf = (value) => (typeof value === "string" && idPattern.test(value) ? value.toLowerCase() : null);
const revisionOf = (value) => (typeof value === "string" && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null);

export const LIFECYCLE_LIMITS = Object.freeze({ reason: 500 });

// The reason and the explicit confirmation both actions need. Anything but a single string value fails.
function problems(body, confirmation) {
  const fields = {};
  const reason = reasonText(body?.reason);
  if (!reason) fields.reason = "Enter a reason of up to 500 characters on one line.";
  if (body?.confirm !== "yes") fields.confirm = confirmation;
  return { reason, fields };
}

// Why a version a form named is no longer where the form expects it, for the stale-state message. Reads only
// versions of this location, so a forged ID from another location says nothing about it.
async function whereIs(tx, location, id) {
  if (!id) return null;
  const version = await tx.listingVersion.findFirst({ where: { id, programLocationId: location.id }, select: { id: true, status: true, versionNumber: true } });
  if (!version) return null;
  const latest = await tx.listingSubmission.findFirst({ where: { listingVersionId: version.id }, orderBy: { submittedRevision: "desc" }, select: { outcome: true } });
  return { ...version, outcome: latest?.outcome ?? null };
}

// ---- Withdraw -------------------------------------------------------------------------------------------------

function notInReview(found) {
  if (!found) return "This listing has no changes in review, so there is nothing to withdraw. Nothing was withdrawn.";
  if (found.status === "PUBLISHED" || found.status === "SUPERSEDED") return `Draft ${found.versionNumber} was published after this page was opened, so it can't be withdrawn. Nothing was withdrawn.`;
  if (found.status === "DISCARDED") return `Draft ${found.versionNumber} was discarded. Nothing was withdrawn.`;
  if (found.status === "DRAFT" && found.outcome === "CHANGES_REQUESTED") return `A reviewer returned draft ${found.versionNumber} for changes after this page was opened, so it is editable again and nothing is in review. Nothing was withdrawn.`;
  if (found.status === "DRAFT" && found.outcome === "WITHDRAWN") return `Draft ${found.versionNumber} was already withdrawn from review, so it is editable again. Nothing was withdrawn.`;
  return `Draft ${found.versionNumber} is not in review any more. Nothing was withdrawn.`;
}

// Takes the exact submission back from review before anyone decides it. The submission becomes WITHDRAWN (it keeps
// its content, evidence and history, and carries no reviewer decision) and the same draft returns to DRAFT at the
// next revision, so a page or form made for the submitted revision (a reviewer's decision, an editor's save, a
// whole-listing confirmation's snapshot) can no longer act. It must be submitted again, with fresh evidence checks
// and, if wanted, a fresh whole-listing confirmation.
export async function withdrawSubmission(tx, actor, location, now, { draftId, submissionId, revision, body }) {
  const version = await tx.listingVersion.findFirst({ where: { programLocationId: location.id, status: "IN_REVIEW" }, select: { ...SELECT, id: true } });
  if (!version) throw changed(notInReview(await whereIs(tx, location, idOf(draftId))));
  if (idOf(draftId) !== version.id) throw changed("The draft this form was opened for is no longer the draft in review for this listing. Nothing was withdrawn.");
  const pending = await tx.listingSubmission.findFirst({ where: { listingVersionId: version.id, outcome: "PENDING" }, select: { id: true, submittedRevision: true } });
  if (!pending || idOf(submissionId) !== pending.id || revisionOf(revision) !== pending.submittedRevision || version.revision !== pending.submittedRevision) {
    throw changed("These changes were submitted again, or changed, after this page was opened. Open the draft to see what is in review now. Nothing was withdrawn.");
  }
  const { reason, fields } = problems(body, "Confirm that you want to withdraw these changes from review.");
  if (Object.keys(fields).length) throw new StaffProblem("invalid", "Check the highlighted fields.", fields);

  await tx.listingLifecycleEvent.create({ data: {
    listingVersionId: version.id, submissionId: pending.id, action: "WITHDRAWN", actorId: actor.id, actorPermissionGroup: EDITOR,
    occurredAt: now, revision: pending.submittedRevision, reason, confirmed: true,
  } });
  const next = pending.submittedRevision + 1;
  const returned = await tx.listingVersion.updateMany({ where: { id: version.id, status: "IN_REVIEW", revision: pending.submittedRevision }, data: { status: "DRAFT", revision: next } });
  if (returned.count !== 1) throw changed("These changes changed while they were being withdrawn. Nothing was withdrawn.");
  const closed = await tx.listingSubmission.updateMany({ where: { id: pending.id, outcome: "PENDING" }, data: { outcome: "WITHDRAWN" } });
  if (closed.count !== 1) throw changed("These changes were decided while they were being withdrawn. Nothing was withdrawn.");
  return { action: "withdraw", number: version.versionNumber, revision: next, first: !version.baseVersionId };
}

// ---- Discard --------------------------------------------------------------------------------------------------

function notOpenDraft(found, open) {
  if (open) return `Draft ${open.versionNumber} was submitted for review after this page was opened. Withdraw it from review first; only then can it be discarded. Nothing was discarded.`;
  if (!found) return "This listing has no open draft, so there is nothing to discard. Nothing was discarded.";
  if (found.status === "DISCARDED") return `Draft ${found.versionNumber} was already discarded. Nothing was discarded.`;
  if (found.status === "PUBLISHED" || found.status === "SUPERSEDED") return `Draft ${found.versionNumber} was published after this page was opened, so it can't be discarded. Nothing was discarded.`;
  return `Draft ${found.versionNumber} is no longer an open draft. Nothing was discarded.`;
}

// Closes the exact open DRAFT. It becomes DISCARDED: final, never published, no longer an open draft, so the
// location's one open-draft slot is free and a new draft starts again from the CURRENT published version (never from
// this one: nothing is rebased, and no approval, evidence record or whole-listing confirmation transfers). Its
// evidence is marked withdrawn; everything else it wrote stays for history.
export async function discardDraft(tx, actor, location, now, { draftId, revision, body }) {
  const draft = await tx.listingVersion.findFirst({ where: { programLocationId: location.id, status: "DRAFT" }, select: { ...SELECT, id: true } });
  if (!draft) {
    const open = await tx.listingVersion.findFirst({ where: { programLocationId: location.id, status: "IN_REVIEW" }, select: { versionNumber: true } });
    throw changed(notOpenDraft(await whereIs(tx, location, idOf(draftId)), open));
  }
  if (idOf(draftId) !== draft.id) throw changed("The draft this form was opened for is no longer the open draft for this listing. Nothing was discarded.");
  if (revisionOf(revision) !== draft.revision) throw changed("This draft was saved, or returned from review, after this page was opened. Read the saved draft before discarding it. Nothing was discarded.");
  const { reason, fields } = problems(body, "Confirm that you want to discard this draft.");
  if (Object.keys(fields).length) throw new StaffProblem("invalid", "Check the highlighted fields.", fields);

  await tx.listingLifecycleEvent.create({ data: {
    listingVersionId: draft.id, submissionId: null, action: "DISCARDED", actorId: actor.id, actorPermissionGroup: EDITOR,
    occurredAt: now, revision: draft.revision, reason, confirmed: true,
  } });
  const closed = await tx.listingVersion.updateMany({ where: { id: draft.id, status: "DRAFT", revision: draft.revision }, data: { status: "DISCARDED" } });
  if (closed.count !== 1) throw changed("This draft changed while it was being discarded. Nothing was discarded.");
  await tx.sourceEvidence.updateMany({ where: { listingVersionId: draft.id, withdrawnAt: null }, data: { withdrawnAt: now } });
  // The draft's reentry acceptance proposal is closed with it: kept for the record as the editor wrote it, never
  // current again and never copied into a new draft.
  await tx.listingReentryProposal.updateMany({ where: { listingVersionId: draft.id, withdrawnAt: null }, data: { withdrawnAt: now } });
  // So are its waiting-period proposals, one per activity at most.
  await tx.listingWaitProposal.updateMany({ where: { listingVersionId: draft.id, withdrawnAt: null }, data: { withdrawnAt: now } });
  return { action: "discard", number: draft.versionNumber, first: !draft.baseVersionId };
}

// ---- What the draft page shows -----------------------------------------------------------------------------------

const OUTCOME_LABELS = Object.freeze({
  PENDING: "In review", CHANGES_REQUESTED: "Returned by a reviewer", PUBLISHED: "Published", WITHDRAWN: "Withdrawn by an editor",
});

// The open draft's earlier submissions with their outcomes (a reviewer's reason, an editor's withdrawal reason), the
// pending submission a withdrawal form must name, and the location's closed (discarded) drafts, metadata only: a
// discarded draft's content is never shown as current, and not at all.
export async function lifecyclePanel(tx, location) {
  const open = await tx.listingVersion.findFirst({ where: { programLocationId: location.id, status: { in: ["DRAFT", "IN_REVIEW"] } }, select: { id: true, status: true } });
  let submissions = [];
  let pending = null;
  let withdrawn = null;
  if (open) {
    const rows = await tx.listingSubmission.findMany({
      where: { listingVersionId: open.id }, orderBy: { submittedRevision: "desc" },
      select: {
        id: true, outcome: true, submittedRevision: true, submittedAt: true, submittedBy: { select: { displayName: true } }, confirmsWholeListing: true,
        decidedAt: true, decisionReason: true, decidedBy: { select: { displayName: true } },
        lifecycleEvents: { where: { action: "WITHDRAWN" }, take: 1, select: { occurredAt: true, reason: true, actor: { select: { displayName: true } } } },
      },
    });
    submissions = rows.map((s) => ({
      id: s.id, outcome: s.outcome, label: OUTCOME_LABELS[s.outcome], revision: s.submittedRevision, submittedBy: s.submittedBy.displayName, submittedAt: s.submittedAt,
      wholeListing: s.confirmsWholeListing, decidedBy: s.decidedBy?.displayName ?? null, decidedAt: s.decidedAt, reason: s.decisionReason,
      withdrawal: s.lifecycleEvents[0] ? { by: s.lifecycleEvents[0].actor.displayName, at: s.lifecycleEvents[0].occurredAt, reason: s.lifecycleEvents[0].reason } : null,
    }));
    pending = open.status === "IN_REVIEW" ? submissions.find((s) => s.outcome === "PENDING") ?? null : null;
    withdrawn = open.status === "DRAFT" && submissions[0]?.outcome === "WITHDRAWN" ? submissions[0].withdrawal : null;
  }
  const discarded = await tx.listingVersion.findMany({
    where: { programLocationId: location.id, status: "DISCARDED" }, orderBy: { versionNumber: "desc" }, take: 10,
    select: {
      versionNumber: true, revision: true, createdAt: true, createdBy: { select: { displayName: true } }, baseVersion: { select: { versionNumber: true } },
      lifecycleEvents: { where: { action: "DISCARDED" }, take: 1, select: { occurredAt: true, reason: true, revision: true, actor: { select: { displayName: true } } } },
      submissions: { select: { id: true } },
    },
  });
  return {
    lifecycle: {
      submissions, pending: pending && { id: pending.id, revision: pending.revision }, withdrawn,
      closed: discarded.map((d) => ({
        number: d.versionNumber, baseNumber: d.baseVersion?.versionNumber ?? null, startedBy: d.createdBy?.displayName ?? null, startedAt: d.createdAt,
        by: d.lifecycleEvents[0]?.actor.displayName ?? null, at: d.lifecycleEvents[0]?.occurredAt ?? null, reason: d.lifecycleEvents[0]?.reason ?? null,
        revision: d.lifecycleEvents[0]?.revision ?? d.revision, submittedTimes: d.submissions.length,
      })),
    },
  };
}
