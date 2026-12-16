// The provider intake inbox (PRD sections 3, 11 to 15; wireframe 13): what SteadRoute delivered to one program after the
// participant approved it and DOC review approved it for delivery (src/delivery/service.js), and the program's recorded
// acknowledgment of receipt.
//
// Access is the INTAKE_STAFF permission only, for the program the URL names, through a current verified assignment that
// covers that program (program-scoped or organization-wide). Manager and listing-editor access alone is never enough, a
// suspended or revoked assignment is refused at once, and another program's record is never found.
// Every read and action re-derives that authority inside its transaction. Opening an item logs the access (actor,
// permission, assignment, record, time; never content) before any content is read, after the actor's intake assignments
// are share-locked and the session is checked again at a fresh reading, so a revocation that commits first is seen and
// one that waits for this transaction takes effect afterwards.
// What a program sees is the delivered snapshot: the name the participant approved with it (their preferred name, when they
// included it; otherwise a neutral reference, never the account's name), the exact information and answers (or question)
// the participant approved. Never the live profile, a private draft, another application, the DOC number, DOC review
// notes or the reviewer's reason. The snapshot is shown only if it still matches the digest the participant consented to.
// Acknowledging receipt is a separate, immutable record; it is not a reply, an admission decision or an offer.
import { currentOffer, fixedTerms, offerFields, deliveredResponses } from "../delivery/offers.js";
import { reviewDueAt } from "../inquiries/consent.js";
import { changed, denied, idPattern } from "../staff/common.js";
import { lockSession } from "../staff/transaction.js";
import { coversProgram } from "./representation.js";
import { applicantLabel, snapshotDigest } from "../delivery/rules.js";
import { PLANNING_FIELDS } from "../participant/planning-fields.js";
import { planningText, releaseText } from "../participant/planning-fields.js";
import { answerText } from "../participant/application-answers.js";
import { topicLabel } from "../participant/inquiry-drafts.js";

const INTAKE = "INTAKE_STAFF";
const KIND_WORDS = Object.freeze({ APPLICATION: "Application", INQUIRY: "Question" });

// The actor's current intake grant covering the program, or null.
const intakeGrant = (grants, program) => grants.find((g) => g.permissionGroup === INTAKE && coversProgram(g, program)) ?? null;

// Who an item is from: the approved name inside the immutable snapshot, read only while the snapshot still matches its
// digest, else a neutral reference. The account's current or earlier display name (the applicant_name column of rows
// delivered before this rule) is never read.
function labelOf(row) {
  try {
    return applicantLabel(row.kind, snapshotDigest(row) === row.contentDigest ? row.content : null);
  } catch {
    return applicantLabel(row.kind, null);
  }
}

const statusOf = (row) => (row.acknowledgment
  ? { key: "acknowledged", label: "Receipt acknowledged", at: row.acknowledgment.acknowledgedAt }
  : { key: "awaiting", label: "Awaiting acknowledgment", at: null });

// The inbox list for one program: counts and one row per delivered item, applications and inquiries kept apart. No
// content is read and nothing is logged here; a row names the applicant, the kind, the delivery time and the status.
export function receiptReminder(row, now) {
  const item = row.withdrawal?.deliveredAt ? row.withdrawal : row;
  if (item === row ? !!row.acknowledgment : !!item.acknowledgedAt) return false;
  return now >= reviewDueAt(item.deliveredAt,{businessDays:5});
}
export async function inboxList(tx, program, now) {
  const rows = await tx.providerInboxItem.findMany({
    where: { programLocation: { programId: program.id } },
    orderBy: [{ deliveredAt: "desc" }, { id: "desc" }],
    select: {
      replies: { orderBy: { sequence: "desc" }, take: 1, select: { category: true, outcome: true } },
      id: true, kind: true, deliveredAt: true, contentDigest: true, content: true, programLocationId: true, formVersionId: true,
      withdrawal: { select: { deliveredAt: true, acknowledgedAt: true } }, acknowledgment: { select: { acknowledgedAt: true } },
      programLocation: { select: { location: { select: { city: true, state: true } } } },
    },
  });
  const shape = (row) => ({
    receiptReminder: receiptReminder(row, now), latest: row.replies[0] ?? null, id: row.id, applicant: labelOf(row), deliveredAt: row.deliveredAt, status: statusOf(row), withdrawal: row.withdrawal?.deliveredAt ? row.withdrawal : null,
    location: `${row.programLocation.location.city}, ${row.programLocation.location.state}`,
  });
  const group = (kind) => {
    const items = rows.filter((row) => row.kind === kind).map(shape);
    return { items, total: items.length, awaiting: items.filter((item) => item.status.key === "awaiting").length };
  };
  return { applications: group("APPLICATION"), inquiries: group("INQUIRY") };
}

// What the program may read of one delivered item, from the stored snapshot.
function present(row) {
  const content = row.content;
  if (row.kind === "INQUIRY") return { kind: "INQUIRY", topic: topicLabel(content.topic), question: content.question };
  return {
    kind: "APPLICATION", formVersionNumber: content.formVersionNumber,
    information: PLANNING_FIELDS.map((spec) => ({ key: spec.key, label: spec.label, text: planningText(spec, content.information[spec.key]) })),
    release: releaseText(content.release.date ? new Date(content.release.date) : null, content.release.certainty),
    answers: content.answers.map((a) => ({ number: a.position, prompt: a.prompt, required: a.required, text: answerText(a, a.value) })),
  };
}

const itemSelect = {
  id: true, kind: true, deliveredAt: true, contentDigest: true, content: true, programLocationId: true, formVersionId: true,
  withdrawal: { select: { deliveredAt: true, acknowledgedAt: true } }, acknowledgment: { select: { acknowledgedAt: true } },
  programLocation: { select: { location: { select: { city: true, state: true } } } },
};

// Opens one delivered item and logs the access. `first` and `recheck` come from the runner; `contextOf` is the
// workspace's authority check (it throws the uniform denial). Returns the view, or null content with `withheld` when the
// stored snapshot no longer matches what the participant approved (nothing is shown or logged then).
export async function openInboxItem(tx, { token, programId, itemId, firstActor, firstNow, recheck, contextOf }) {
  if (!idPattern.test(itemId)) throw denied();
  const first = await contextOf(tx, firstActor, firstNow, programId);
  if (!intakeGrant(first.grants, first.program)) throw denied();
  const named = await tx.providerInboxItem.findFirst({ where: { id: itemId, programLocation: { programId: first.program.id } }, select: { id: true } });
  if (!named) throw denied();
  // Locks (these may wait), then one fresh reading for every decision.
  await tx.$queryRaw`SELECT id FROM access_assignments WHERE account_id = ${firstActor.id}::uuid AND permission_group = 'INTAKE_STAFF' FOR SHARE`;
  await lockSession(tx, token);
  const { actor, now } = await recheck();
  const current = await contextOf(tx, actor, now, programId);
  const grant = intakeGrant(current.grants, current.program);
  if (!grant) throw denied();
  const row = await tx.providerInboxItem.findFirst({ where: { id: itemId, programLocation: { programId: current.program.id } }, select: itemSelect });
  if (!row) throw denied();
  const base = {
    program: current.program, roles: current.roles, actor,
    item: {
      id: row.id, kind: row.kind, kindWord: KIND_WORDS[row.kind], applicant: labelOf(row), deliveredAt: row.deliveredAt, status: statusOf(row), withdrawal: row.withdrawal?.deliveredAt ? row.withdrawal : null,
      location: `${row.programLocation.location.city}, ${row.programLocation.location.state}`,
    },
  };
  if (snapshotDigest(row) !== row.contentDigest) return { ...base, withheld: true, content: null };
  await tx.sensitiveAccessEvent.create({
    data: {
      actorId: actor.id, permissionGroup: INTAKE, assignmentId: grant.id, facilityId: null,
      recordType: "PROVIDER_INBOX_ITEM", recordId: row.id, action: "OPENED_BY_PROVIDER", occurredAt: now,
    },
  });
  const replies = await tx.providerReply.findMany({
    where: { inboxItemId: row.id }, orderBy: { sequence: "asc" },
    select: { sequence: true, ...fixedTerms, responses: deliveredResponses, reminders: { orderBy: { hours: "asc" }, take: 1, select: { hours: true } }, queuedAt: true, outcome: true, reason: true, decidedAt: true },
  });
  return { ...base, replies, withheld: false, content: present(row), canAcknowledge: !row.acknowledgment };
}

// Records the program's acknowledgment of receipt, once, with the time. Needs the same current intake authority as
// opening, and the actor's own earlier logged opening of this exact item: receipt is acknowledged by someone who read it.
export async function acknowledgeInboxItem(tx, { withdrawalStamp, reply, token, programId, itemId, firstActor, firstNow, recheck, contextOf }) {
  if (!idPattern.test(itemId)) throw denied();
  const first = await contextOf(tx, firstActor, firstNow, programId);
  if (!intakeGrant(first.grants, first.program)) throw denied();
  const named = await tx.providerInboxItem.findFirst({ where: { id: itemId, programLocation: { programId: first.program.id } }, select: { id: true } });
  if (!named) throw denied();
  await tx.$queryRaw`SELECT id FROM access_assignments WHERE account_id = ${firstActor.id}::uuid AND permission_group = 'INTAKE_STAFF' FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM provider_inbox_items WHERE id = ${itemId}::uuid FOR UPDATE`;
  await lockSession(tx, token);
  const { actor, now } = await recheck();
  const current = await contextOf(tx, actor, now, programId);
  const grant = intakeGrant(current.grants, current.program);
  if (!grant) throw denied();
  const row = await tx.providerInboxItem.findFirst({
    where: { id: itemId, programLocation: { programId: current.program.id } },
    select: { id: true, kind: true, contentDigest: true, content: true, programLocationId: true, formVersionId: true, acknowledgment: { select: { acknowledgedAt: true, acknowledgedBy: { select: { displayName: true } } } } },
  });
  if (!row) throw denied();
  const notice = await tx.deliveryWithdrawal.findUnique({ where: { inboxItemId: row.id }, select: { deliveredAt: true, acknowledgedAt: true } });
  if (withdrawalStamp !== undefined) {
    if (!notice?.deliveredAt || notice.deliveredAt.toISOString() !== withdrawalStamp || notice.acknowledgedAt) throw denied();
    if (!await tx.sensitiveAccessEvent.count({ where: { actorId: actor.id, recordType: "PROVIDER_INBOX_ITEM", recordId: row.id, action: "OPENED_BY_PROVIDER", occurredAt: { gte: notice.deliveredAt } } })) throw denied();
    return tx.deliveryWithdrawal.update({ where: { inboxItemId: row.id }, data: { acknowledgedAt: now, acknowledgedById: grant.id }, select: { acknowledgedAt: true } });
  }
  if (reply && notice?.deliveredAt) throw changed("A withdrawal notice has arrived. Coordinate closure with DOC.");
  if (reply && (!row.acknowledgment || snapshotDigest(row) !== row.contentDigest)) throw denied();
  if (!reply && row.acknowledgment) return { status: "already", applicant: labelOf(row), kind: row.kind, acknowledgedAt: row.acknowledgment.acknowledgedAt, by: row.acknowledgment.acknowledgedBy.displayName };
  const opened = await tx.sensitiveAccessEvent.count({ where: { actorId: actor.id, recordType: "PROVIDER_INBOX_ITEM", recordId: row.id, action: "OPENED_BY_PROVIDER" } });
  if (opened === 0) throw changed("Open and read the delivered item before acknowledging receipt. Nothing was recorded.");
  if (reply) {
    const location = await tx.programLocation.findUnique({ where: { id: row.programLocationId } });
    if (location?.participationStatus !== "PARTICIPATING") throw changed("Communication with this program is paused.");
    const last = await tx.providerReply.findFirst({ where: { inboxItemId: itemId }, orderBy: { sequence: "desc" } });
    const sequence = (last?.sequence ?? 0) + 1;
    if ((last && !last.outcome) || reply.sequence !== String(sequence)) throw changed("The conversation changed. Reopen the item to see the latest response.");
    const categories = row.kind === "INQUIRY" ? ["Reply"] : ["Reply", "Information requested", "Under consideration", "Waitlisted", "Declined", "Offer", "Offer withdrawn"];
    const body = typeof reply.body === "string" ? reply.body.trim() : "";
    if (!body || body.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body) || reply.confirm !== "yes" || !categories.includes(reply.category)) {
      throw changed("Choose an available response, enter up to 2,000 characters and confirm the message.");
    }
    const fields = offerFields(reply, now);
    if (reply.category === "Offer withdrawn" && (await currentOffer(tx, itemId))?.category !== "Offer") throw changed("There is no current offer to withdraw.");
    return tx.providerReply.create({ data: { ...fields, inboxItemId: itemId, sequence, category: reply.category, body, senderAssignmentId: grant.id, queuedAt: now, dueAt: reviewDueAt(now) }, select: { id: true } });
  }
  await tx.providerReceiptAcknowledgment.create({ data: { inboxItemId: row.id, acknowledgedById: actor.id, assignmentId: grant.id, acknowledgedAt: now } });
  return { status: "acknowledged", applicant: labelOf(row), kind: row.kind, acknowledgedAt: now };
}
