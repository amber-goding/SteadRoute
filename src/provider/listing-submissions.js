import { evidenceField } from "../catalog/format.js";
import { freshnessExpiresAt, isFresh } from "../catalog/freshness.js";
import { StaffProblem, changed, denied, idPattern, reasonText } from "../staff/common.js";
import { DRAFT_FIELDS, changedGroups, describe, editableValues } from "./listing-draft.js";
import { SELECT, openOf, publishedOf } from "./listing-drafts.js";
import {
  CHANGES_CHECK, CHECK_LABELS, EVIDENCE_PROBLEMS, MINIMUM_CHECKS, OVERDUE_MESSAGE, REENTRY_LABELS, REQUIRED_CHECKS, WHOLE_CHECK,
  confirmationPlan, evaluateMinimums, evidenceEligibility, parseEvidence, reentryObserved, valueDigest,
} from "./listing-review.js";
import { REENTRY_SELECT, listingSnapshot } from "./listing-snapshot.js";

// Publication review (PRD sections 8 and 9). An authorized listing editor submits the exact draft ID and revision;
// the draft is then IN_REVIEW and locked (the draft service only ever edits DRAFT versions). A designated reviewer
// either requests changes with a reason, which returns the draft to editing at a new revision, or publishes it
// after completing the required checks. Every function takes the caller's transaction and an actor the workspace
// service already verified; each rereads the state it decides on inside that transaction. Participation settings,
// inquiry and application settings and every other program-location row are never read for writing here, so
// publication cannot turn a research listing into a participating one.

const OWN_SUBMISSION = "You submitted these changes, so another designated reviewer must decide them.";
const idOf = (value) => (typeof value === "string" && idPattern.test(value) ? value.toLowerCase() : null);
const revisionOf = (value) => (typeof value === "string" && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null);

// ---- What an editor sees on the draft page ------------------------------------------------------------------

const EVIDENCE_SELECT = {
  id: true, fieldKey: true, sourceType: true, sourceTitle: true, sourceUrl: true, retrievedAt: true, confirmedAt: true, valueDigest: true,
  recordedBy: { select: { displayName: true } },
};
const evidenceDate = (row) => row.confirmedAt ?? row.retrievedAt;
const PUBLIC_SOURCES = new Set(["PUBLIC_WEBPAGE", "PUBLIC_DOCUMENT"]);
// A source address is shown only for a public source, as on participants' profiles.
const evidenceView = (row) => row && {
  id: row.id, sourceType: row.sourceType, title: row.sourceTitle, url: PUBLIC_SOURCES.has(row.sourceType) ? row.sourceUrl : null, date: evidenceDate(row), recordedBy: row.recordedBy?.displayName ?? null,
};

// Evidence recorded for proposed values on this version that still applies: digest-bound and not withdrawn.
const proposalEvidence = (tx, versionId) => tx.sourceEvidence.findMany({
  where: { listingVersionId: versionId, valueDigest: { not: null }, withdrawnAt: null }, select: EVIDENCE_SELECT, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
});
// The newest record written for exactly this value that may still support it NOW. A matching digest is not enough:
// the entry rules (a source type, an attributable description, a current date) are checked again against `now`,
// so evidence that has aged out, or that was never eligible, does not count at resubmission or publication.
const matching = (rows, key, value) => {
  const digest = valueDigest(key, value);
  return rows.filter((row) => row.fieldKey === key && row.valueDigest === digest).reverse();
};
const supports = (rows, key, value, now) => matching(rows, key, value).find((row) => evidenceEligibility(row, now).ok) ?? null;
// When a record was written for this exact value but no longer qualifies, why (for the editor's and reviewer's pages).
const lapsed = (rows, key, value, now) => {
  const row = matching(rows, key, value).find((r) => !evidenceEligibility(r, now).ok);
  return row ? { ...evidenceView(row), problem: EVIDENCE_PROBLEMS[evidenceEligibility(row, now).problem] } : null;
};

// The submit panel and the state of review for the open version of a location, for the editor's draft page.
export async function submissionPanel(tx, location, now) {
  const open = await tx.listingVersion.findFirst({
    where: { programLocationId: location.id, status: { in: ["DRAFT", "IN_REVIEW"] } },
    select: { ...SELECT, listingType: true },
  });
  if (!open) return { review: null };
  const latest = await tx.listingSubmission.findFirst({
    where: { listingVersionId: open.id }, orderBy: [{ submittedRevision: "desc" }],
    select: { id: true, outcome: true, submittedAt: true, decidedAt: true, decisionReason: true, changedFields: true, submittedBy: { select: { displayName: true } } },
  });
  if (open.status === "IN_REVIEW") {
    return { review: { state: "in-review", submittedBy: latest?.submittedBy.displayName ?? null, submittedAt: latest?.submittedAt ?? null, groups: (latest?.changedFields ?? []).map((k) => DRAFT_FIELDS[k]) } };
  }
  const returned = latest?.outcome === "CHANGES_REQUESTED" ? { reason: latest.decisionReason, at: latest.decidedAt } : null;
  const published = await publishedOf(tx, location.id);
  const base = open.baseVersionId && published?.id === open.baseVersionId ? published : null;
  const blockers = [];
  if (!published || !base) blockers.push("The published listing changed after this draft started, so it can't be submitted. It no longer matches the version it was started from.");
  else if (!isFresh(published, now)) blockers.push(OVERDUE_MESSAGE);
  const values = editableValues(open);
  const groups = base ? changedGroups(editableValues(base), values) : [];
  if (base && !groups.length) blockers.push("Nothing to review yet: this draft has no changes from its base version.");
  const evidence = await proposalEvidence(tx, open.id);
  const wholeAllowed = Boolean(base) && base.listingType === "PROVIDER_MANAGED";
  return {
    review: {
      state: "draft", returned, blockers, wholeAllowed, snapshot: wholeAllowed ? await listingSnapshot(tx, open.id) : null,
      groups: groups.map((key) => ({ key, label: DRAFT_FIELDS[key], evidence: evidenceView(supports(evidence, key, values[key], now)), lapsed: lapsed(evidence, key, values[key], now) })),
    },
  };
}

// ---- Submit -------------------------------------------------------------------------------------------------

// Submits the exact open draft for review. The draft ID and revision the form was built from must still be the
// draft's, the base version must still be the published one and still fresh, every changed field group needs
// evidence recorded for exactly its proposed value, and the editor must attest. Nothing is written otherwise.
export async function submitDraft(tx, actor, location, now, { draftId, revision, body }) {
  const draft = await tx.listingVersion.findFirst({ where: { programLocationId: location.id, status: "DRAFT" }, select: { ...SELECT, id: true } });
  if (!draft) {
    const open = await openOf(tx, location.id);
    throw changed(open ? "These changes are already in review." : "This listing no longer has an open draft.");
  }
  if (idOf(draftId) !== draft.id) throw changed("The draft this form was opened for is no longer the open draft for this listing. Nothing was submitted.");
  if (revisionOf(revision) !== draft.revision) throw changed("This draft was saved by someone else after you opened it. Review the saved draft, then submit it. Nothing was submitted.");

  const published = await publishedOf(tx, location.id);
  if (!published || published.id !== draft.baseVersionId) throw changed("The published listing changed after this draft started. It no longer matches the version it was started from, so it can't be submitted.");
  if (!isFresh(published, now)) throw changed(OVERDUE_MESSAGE);
  const values = editableValues(draft);
  const groups = changedGroups(editableValues(published), values);
  if (!groups.length) throw changed("Nothing to review: this draft has no changes from base version " + published.versionNumber + ".");

  const recorded = await proposalEvidence(tx, draft.id);
  const missing = groups.filter((key) => !supports(recorded, key, values[key], now));
  const { entries, errors } = parseEvidence(body, missing, now);
  if (body?.attest !== "yes") errors.attest = "Confirm that these changes are accurate and that you are authorized to submit them.";
  // A whole-listing confirmation is a provider's own statement. A research listing has none to give. It confirms
  // the exact version and revision the editor was shown, so it must carry the digest of that read-only snapshot.
  const whole = published.listingType === "PROVIDER_MANAGED" && body?.whole === "yes";
  const snapshot = whole ? await listingSnapshot(tx, draft.id) : null;
  if (whole && body?.snapshot !== snapshot.digest) {
    errors.whole = "The listing details shown to you have changed, or were not shown. Read the exact version below, then confirm the whole listing again.";
  }
  if (Object.keys(errors).length) throw new StaffProblem("invalid", "Check the highlighted fields.", errors);

  // Lock the draft first: the same transaction can then only ever submit the exact revision it read.
  const { count } = await tx.listingVersion.updateMany({ where: { id: draft.id, status: "DRAFT", revision: draft.revision }, data: { status: "IN_REVIEW" } });
  if (count !== 1) throw changed("This draft changed while it was being submitted. Nothing was submitted.");
  const baseValues = editableValues(published);
  for (const key of missing) {
    const entry = entries[key];
    const confirmation = entry.sourceType === "PROVIDER_CONFIRMATION";
    await tx.sourceEvidence.create({ data: {
      listingVersionId: draft.id, fieldKey: key, sourceType: entry.sourceType, sourceTitle: entry.sourceTitle, sourceUrl: entry.sourceUrl,
      confirmedAt: confirmation ? entry.at : null, retrievedAt: confirmation ? null : entry.at,
      originalValue: { value: values[key] ?? null, base: baseValues[key] ?? null }, recordedById: actor.id, valueDigest: valueDigest(key, values[key]),
    } });
  }
  await tx.listingSubmission.create({ data: {
    listingVersionId: draft.id, baseVersionId: published.id, submittedRevision: draft.revision, submittedById: actor.id, submittedAt: now,
    attestationConfirmed: true, confirmsWholeListing: whole, confirmedSnapshotDigest: whole ? snapshot.digest : null, changedFields: groups,
  } });
  return { number: draft.versionNumber, groups: groups.map((key) => DRAFT_FIELDS[key]) };
}

// ---- Reviewer queue and detail ---------------------------------------------------------------------------------

const PROGRAM_SELECT = {
  id: true, participationStatus: true, inquiriesEnabled: true, applicationsEnabled: true,
  location: { select: { city: true, state: true } },
  program: { select: { id: true, name: true, category: true, organization: { select: { legalName: true, publicName: true, status: true } } } },
};
const orgName = (o) => o.publicName ?? o.legalName;

export async function reviewQueue(tx) {
  const row = (s) => ({
    versionId: s.listingVersionId, number: s.listingVersion.versionNumber, program: s.listingVersion.programLocation.program.name,
    organization: orgName(s.listingVersion.programLocation.program.organization),
    city: s.listingVersion.programLocation.location.city, state: s.listingVersion.programLocation.location.state,
    providerManaged: s.listingVersion.listingType === "PROVIDER_MANAGED", submittedBy: s.submittedBy.displayName, submittedAt: s.submittedAt,
    groups: s.changedFields.map((k) => DRAFT_FIELDS[k]), outcome: s.outcome, decidedAt: s.decidedAt, reason: s.decisionReason,
  });
  const select = {
    listingVersionId: true, outcome: true, submittedAt: true, decidedAt: true, decisionReason: true, changedFields: true, submittedBy: { select: { displayName: true } },
    listingVersion: { select: { versionNumber: true, listingType: true, programLocation: { select: PROGRAM_SELECT } } },
  };
  const pending = await tx.listingSubmission.findMany({ where: { outcome: "PENDING", listingVersion: { status: "IN_REVIEW" } }, orderBy: [{ submittedAt: "asc" }, { id: "asc" }], select });
  // A withdrawal is an editor's action, not a decision: it is listed separately, with who withdrew it and why, and
  // never among the reviewers' decisions.
  const decided = await tx.listingSubmission.findMany({ where: { outcome: { in: ["CHANGES_REQUESTED", "PUBLISHED"] } }, orderBy: [{ decidedAt: "desc" }, { id: "desc" }], take: 10, select });
  const withdrawn = await tx.listingSubmission.findMany({
    where: { outcome: "WITHDRAWN" }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 10,
    select: { ...select, lifecycleEvents: { where: { action: "WITHDRAWN" }, take: 1, select: { occurredAt: true, reason: true, actor: { select: { displayName: true } } } } },
  });
  return {
    pending: pending.map(row), decided: decided.map(row),
    withdrawn: withdrawn.map((s) => ({ ...row(s), withdrawnBy: s.lifecycleEvents[0]?.actor.displayName ?? null, withdrawnAt: s.lifecycleEvents[0]?.occurredAt ?? null, reason: s.lifecycleEvents[0]?.reason ?? null })),
  };
}

const FIELD_ORDER = Object.keys(DRAFT_FIELDS);

// The decision and withdrawal record of every submission of a version, newest first. A withdrawal is the editor's
// action (who, when, why), never a reviewer's decision.
const historyOf = (submissions) => submissions.map((s) => ({
  outcome: s.outcome, revision: s.submittedRevision, submittedBy: s.submittedBy.displayName, submittedAt: s.submittedAt, decidedBy: s.decidedBy?.displayName ?? null,
  decidedAt: s.decidedAt, reason: s.decisionReason, appliedAt: s.appliedConfirmationAt, basis: s.confirmationBasis,
  withdrawnBy: s.lifecycleEvents[0]?.actor.displayName ?? null, withdrawnAt: s.lifecycleEvents[0]?.occurredAt ?? null, withdrawalReason: s.lifecycleEvents[0]?.reason ?? null,
}));

// Rows a decision depends on, read in the caller's transaction.
async function loadCase(tx, versionId) {
  const version = await tx.listingVersion.findUnique({
    where: { id: versionId },
    select: { ...SELECT, listingType: true, intakeStatus: true, programLocationId: true, programLocation: { select: PROGRAM_SELECT } },
  });
  if (!version) throw denied();
  const submissions = await tx.listingSubmission.findMany({
    where: { listingVersionId: version.id }, orderBy: [{ submittedRevision: "desc" }],
    select: {
      id: true, outcome: true, submittedRevision: true, submittedAt: true, submittedById: true, baseVersionId: true, confirmsWholeListing: true, changedFields: true,
      decidedAt: true, decisionReason: true, appliedConfirmationAt: true, confirmationBasis: true,
      submittedBy: { select: { displayName: true } }, decidedBy: { select: { displayName: true } },
      lifecycleEvents: { where: { action: "WITHDRAWN" }, take: 1, select: { occurredAt: true, reason: true, actor: { select: { displayName: true } } } },
    },
  });
  if (!submissions.length) throw denied();
  return { version, submissions, pending: version.status === "IN_REVIEW" ? submissions.find((s) => s.outcome === "PENDING") ?? null : null };
}

async function minimumsFor(tx, version) {
  const reentry = await tx.listingReentryFact.findUnique({ where: { listingVersionId: version.id }, select: REENTRY_SELECT });
  const evidenceCount = await tx.sourceEvidence.count({ where: { listingVersionId: version.id, withdrawnAt: null } });
  const place = version.programLocation;
  return evaluateMinimums({ program: place.program, organization: place.program.organization, location: place.location, reentry, version, evidenceCount });
}

const observedText = {
  IDENTITY: (o) => `${o.program} · ${o.organization} (${String(o.organizationStatus).toLowerCase()})`,
  ARIZONA_LOCATION: (o) => `${o.city}, ${o.state}`,
  CATEGORY: (o) => (o.category === "SOBER_LIVING" ? "Sober living" : o.category === "TRANSITIONAL_HOUSING" ? "Transitional housing" : "Not recorded"),
  REENTRY_ACCEPTANCE: (o) => REENTRY_LABELS[o.acceptance] ?? "Not yet confirmed",
  CONTACT_OR_SOURCE: (o) => [o.publicPhone && "public phone", o.publicWebsite && "public website", o.evidenceRecords && `${o.evidenceRecords} source evidence record${o.evidenceRecords === 1 ? "" : "s"}`].filter(Boolean).join(", ") || "None recorded",
};

// The reviewer's detail lines for the reentry value: its conditions, who recorded it and what supports it.
const reentryLines = (o) => [
  o.conditions && `Conditions: ${o.conditions}`,
  o.reviewedBy && `Recorded by ${o.reviewedBy}`,
  o.support && `Supported by ${[o.support.type === "PROVIDER_CONFIRMATION" ? "provider confirmation" : o.support.type === "PUBLIC_WEBPAGE" ? "a public web page" : o.support.type === "PUBLIC_DOCUMENT" ? "a public document" : "a reviewer's contact with the program", o.support.title, o.support.url].filter(Boolean).join(" · ")}`,
].filter(Boolean);

// Everything the reviewer's page shows for one submission: the proposed changes next to the base and current
// publication, who proposed them and with what evidence, what is unknown, the minimums, and what publication would
// do to the freshness clock. Reading changes nothing.
export async function reviewDetail(tx, actor, now, versionId) {
  const { version, submissions, pending } = await loadCase(tx, versionId);
  const latest = submissions[0];
  const published = await publishedOf(tx, version.programLocationId);
  const base = await tx.listingVersion.findUnique({ where: { id: latest.baseVersionId }, select: { ...SELECT, listingType: true, lastValidConfirmationAt: true } });
  const baseValues = editableValues(base);
  const values = editableValues(version);
  const groups = FIELD_ORDER.filter((key) => latest.changedFields.includes(key));
  const edits = await tx.listingDraftEdit.findMany({ where: { listingVersionId: version.id }, select: { fieldKey: true, editedAt: true, editor: { select: { displayName: true } } } });
  const evidence = await proposalEvidence(tx, version.id);
  const copied = await tx.sourceEvidence.findMany({
    where: { listingVersionId: version.id, valueDigest: null, withdrawnAt: null }, select: EVIDENCE_SELECT, orderBy: [{ fieldKey: "asc" }, { id: "asc" }],
  });
  const place = version.programLocation;
  const baseMoved = !published || published.id !== latest.baseVersionId;
  const overdue = Boolean(published) && !isFresh(published, now);
  const own = latest.submittedById === actor.id;
  const common = {
    submission: { id: latest.id, revision: latest.submittedRevision, submittedBy: latest.submittedBy.displayName, submittedAt: latest.submittedAt, wholeListing: latest.confirmsWholeListing, outcome: latest.outcome },
    version: { id: version.id, number: version.versionNumber, status: version.status, revision: version.revision, providerManaged: version.listingType === "PROVIDER_MANAGED" },
    place: { program: place.program.name, organization: orgName(place.program.organization), city: place.location.city, state: place.location.state },
    participation: { status: place.participationStatus, inquiries: place.inquiriesEnabled, applications: place.applicationsEnabled },
    base: { number: base.versionNumber, confirmedAt: base.lastValidConfirmationAt },
    current: published && { number: published.versionNumber, confirmedAt: published.lastValidConfirmationAt, expiresAt: freshnessExpiresAt(published) },
    baseMoved, overdue, own, history: historyOf(submissions),
  };
  // Once an editor has withdrawn the submission, or discarded the draft, its content is the editor's own work (or
  // closed) and is not shown to a reviewer as current: only the submission record and its history remain.
  if (latest.outcome === "WITHDRAWN" || version.status === "DISCARDED") {
    return { ...common, closed: true, pending: false, canDecide: false };
  }
  const minimums = await minimumsFor(tx, version);
  const snapshot = await listingSnapshot(tx, version.id);
  const wholeOffered = version.listingType === "RESEARCH";
  const planFor = (reviewerWhole) => (pending && published && !baseMoved
    ? confirmationPlan({ listingType: version.listingType, base: published, confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, reviewerWhole, now })
    : null);
  const shown = (plan) => (plan?.ok ? { at: plan.at, basis: plan.basis, notes: plan.notes } : null);

  return {
    ...common, closed: false, pending: Boolean(pending), canDecide: Boolean(pending) && !own && !baseMoved && !overdue,
    fields: groups.map((key) => {
      const edit = edits.find((e) => e.fieldKey === key);
      const support = supports(evidence, key, values[key], now);
      return {
        key, label: DRAFT_FIELDS[key], base: describe(key, baseValues), proposed: describe(key, values), proposer: edit?.editor.displayName ?? null, proposedAt: edit?.editedAt ?? null,
        evidence: evidenceView(support), lapsed: support ? null : lapsed(evidence, key, values[key], now),
        stale: evidence.filter((row) => row.fieldKey === key && row !== support && !matching(evidence, key, values[key]).includes(row)).length,
      };
    }),
    unchangedLabels: FIELD_ORDER.filter((key) => !groups.includes(key)).map((key) => DRAFT_FIELDS[key]),
    copied: copied.map((row) => ({ ...evidenceView(row), field: evidenceField(row.fieldKey), changes: latest.changedFields.includes(row.fieldKey) })),
    unknowns: snapshot.unknowns, snapshot,
    minimums: Object.keys(MINIMUM_CHECKS).map((key) => ({
      key, label: MINIMUM_CHECKS[key], met: minimums[key].met, reason: minimums[key].reason, observed: observedText[key](minimums[key].observed),
      lines: key === "REENTRY_ACCEPTANCE" ? reentryLines(minimums[key].observed) : [],
    })),
    plan: shown(planFor(false)), planWithWhole: wholeOffered ? shown(planFor(true)) : null, wholeOffered,
  };
}

// ---- Decisions -----------------------------------------------------------------------------------------------

// Loads the undecided submission a decision form names and refuses anything that has moved on: another version,
// a decided submission, a different submission or revision than the page was built from, or the reviewer's own.
async function pendingFor(tx, actor, { versionId, submissionId, revision }) {
  const id = idOf(versionId);
  if (!id) throw denied();
  const { version, pending, submissions } = await loadCase(tx, id);
  if (!pending) {
    throw changed(submissions[0].outcome === "WITHDRAWN"
      ? "The editor withdrew these changes from review, so there is nothing to decide. They can be submitted again."
      : "These changes are no longer waiting for review. They were already decided.");
  }
  if (idOf(submissionId) !== pending.id || revisionOf(revision) !== pending.submittedRevision || version.revision !== pending.submittedRevision) {
    throw changed("This submission changed after the page was loaded. Open it again to see what is waiting for review.");
  }
  if (pending.submittedById === actor.id) throw changed(OWN_SUBMISSION);
  return { version, pending };
}

// Returns the draft to its editors with the reviewer's reason. The revision moves on, so pages opened before the
// review can't save over it; the submission, its evidence and its history are kept.
export async function requestChanges(tx, actor, now, form) {
  const { version, pending } = await pendingFor(tx, actor, form);
  const reason = reasonText(form.reason);
  if (!reason) throw new StaffProblem("invalid", "Check the highlighted fields.", { reason: "Enter a reason of up to 500 characters on one line." });
  const returned = await tx.listingVersion.updateMany({ where: { id: version.id, status: "IN_REVIEW", revision: pending.submittedRevision }, data: { status: "DRAFT", revision: pending.submittedRevision + 1 } });
  if (returned.count !== 1) throw changed();
  const decided = await tx.listingSubmission.updateMany({
    where: { id: pending.id, outcome: "PENDING" }, data: { outcome: "CHANGES_REQUESTED", decidedById: actor.id, decidedAt: now, decisionReason: reason },
  });
  if (decided.count !== 1) throw changed();
  return { returned: true, number: version.versionNumber, program: version.programLocation.program.name };
}

// Publishes exactly the reviewed content. Everything the decision depends on is read again here: the submission
// and revision, the published base version (still the one submitted against, and still fresh: an overdue listing
// is refused because reinstatement is not built), the structured minimums, and the evidence for every changed
// field. The reviewer must explicitly record each required check; none is inferred. The old version is
// superseded and this one published in one transaction, with the freshness clock set from a valid confirmation
// and never from the click.
export async function publish(tx, actor, now, form) {
  const { version, pending } = await pendingFor(tx, actor, form);
  const body = form.body;
  const published = await publishedOf(tx, version.programLocationId);
  if (!published || published.id !== pending.baseVersionId) throw changed("The published listing changed after these changes were submitted, so they can't be published. Request changes instead.");
  if (!isFresh(published, now)) throw changed(OVERDUE_MESSAGE);

  const values = editableValues(version);
  const groups = FIELD_ORDER.filter((key) => changedGroups(editableValues(published), values).includes(key));
  if (groups.join() !== FIELD_ORDER.filter((key) => pending.changedFields.includes(key)).join()) throw changed("The proposed content no longer matches what was submitted. Request changes instead.");
  const evidence = await proposalEvidence(tx, version.id);
  const minimums = await minimumsFor(tx, version);
  const whole = version.listingType === "RESEARCH" && body?.[`check_${WHOLE_CHECK}`] === "yes";

  const errors = {};
  for (const key of Object.keys(MINIMUM_CHECKS)) {
    if (!minimums[key].met) errors[key] = `Not yet confirmed. ${minimums[key].reason}`;
  }
  const unsupported = groups.filter((key) => !supports(evidence, key, values[key], now));
  if (unsupported.length) {
    const outOfDate = unsupported.filter((key) => lapsed(evidence, key, values[key], now));
    const missing = unsupported.filter((key) => !outOfDate.includes(key));
    errors[CHANGES_CHECK] = [
      missing.length && `Changed fields without evidence recorded for the proposed value: ${missing.map((k) => DRAFT_FIELDS[k]).join(", ")}.`,
      outOfDate.length && `Evidence recorded for ${outOfDate.map((k) => DRAFT_FIELDS[k]).join(", ")} no longer qualifies (${[...new Set(outOfDate.map((k) => lapsed(evidence, k, values[k], now).problem))].join("; ")}). Request changes so the editor can record replacement evidence.`,
    ].filter(Boolean).join(" ");
  }
  // A whole-listing review confirms the exact version and revision the reviewer was shown.
  const snapshot = whole ? await listingSnapshot(tx, version.id) : null;
  if (whole && body?.snapshot !== snapshot.digest) {
    errors[WHOLE_CHECK] = "The listing details shown to you have changed, or were not shown. Read the exact version on this page, then confirm the whole-listing review again.";
  }
  for (const key of REQUIRED_CHECKS) if (!errors[key] && body?.[`check_${key}`] !== "yes") errors[key] = "Confirm this check to publish.";
  if (Object.keys(errors).length) throw new StaffProblem("invalid", "Check the highlighted fields.", errors);

  const plan = confirmationPlan({ listingType: version.listingType, base: published, confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, reviewerWhole: whole, now });
  if (!plan.ok) throw changed(OVERDUE_MESSAGE);

  const observed = {
    ...Object.fromEntries(Object.keys(MINIMUM_CHECKS).map((key) => [key, minimums[key].observed])),
    [CHANGES_CHECK]: { changed: groups, evidence: Object.fromEntries(groups.map((key) => [key, supports(evidence, key, values[key], now).id])) },
    ...(whole ? { [WHOLE_CHECK]: { baseVersion: published.versionNumber, reviewedAt: now.toISOString(), revision: version.revision, snapshotDigest: snapshot.digest } } : {}),
  };
  await tx.listingReviewCheck.createMany({
    data: [...REQUIRED_CHECKS, ...(whole ? [WHOLE_CHECK] : [])].map((key) => ({ submissionId: pending.id, checkKey: key, reviewerId: actor.id, checkedAt: now, observed: observed[key] })),
  });

  const superseded = await tx.listingVersion.updateMany({ where: { id: published.id, status: "PUBLISHED" }, data: { status: "SUPERSEDED" } });
  if (superseded.count !== 1) throw changed("The published listing changed while this was being decided. Nothing was published.");
  const live = await tx.listingVersion.updateMany({
    where: { id: version.id, status: "IN_REVIEW", revision: pending.submittedRevision },
    data: { status: "PUBLISHED", reviewedById: actor.id, reviewedAt: now, publishedById: actor.id, publishedAt: now, lastValidConfirmationAt: plan.at },
  });
  if (live.count !== 1) throw changed("These changes changed while they were being decided. Nothing was published.");

  // Evidence that does not certify the published content stays for history but is withdrawn: copied evidence for
  // a field whose value changed, and evidence recorded for a value that was not the one published.
  const certifying = new Set(groups.map((key) => supports(evidence, key, values[key], now).id));
  await tx.sourceEvidence.updateMany({ where: { listingVersionId: version.id, valueDigest: null, withdrawnAt: null, fieldKey: { in: groups } }, data: { withdrawnAt: now } });
  const stale = evidence.filter((row) => !certifying.has(row.id)).map((row) => row.id);
  if (stale.length) await tx.sourceEvidence.updateMany({ where: { id: { in: stale } }, data: { withdrawnAt: now } });
  for (const key of groups) {
    await tx.sourceEvidence.update({ where: { id: supports(evidence, key, values[key], now).id }, data: { reviewedById: actor.id, reviewedAt: now, reviewedValue: { value: values[key] ?? null } } });
  }
  const decided = await tx.listingSubmission.updateMany({
    where: { id: pending.id, outcome: "PENDING" },
    data: { outcome: "PUBLISHED", decidedById: actor.id, decidedAt: now, appliedConfirmationAt: plan.at, confirmationBasis: plan.basis },
  });
  if (decided.count !== 1) throw changed();
  return { number: version.versionNumber, program: version.programLocation.program.name, basis: plan.basis, at: plan.at, previous: published.versionNumber };
}

export { CHECK_LABELS };
