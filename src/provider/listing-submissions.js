import { evidenceField } from "../catalog/format.js";
import { freshnessExpiresAt, isFresh } from "../catalog/freshness.js";
import { StaffProblem, changed, denied, idPattern, reasonText } from "../staff/common.js";
import { DRAFT_FIELDS, GROUP_LABELS, REENTRY_GROUP, changedGroups, describe, editableValues, waitGroupOf } from "./listing-draft.js";
import { EMPTY_VALUES, SELECT, everPublished, isFirstListing, openOf, publishedOf } from "./listing-drafts.js";
import {
  CHANGES_CHECK, CHECK_LABELS, EVIDENCE_PROBLEMS, FIRST_LISTING_EXPIRED, MINIMUM_CHECKS, OVERDUE_MESSAGE, REENTRY_LABELS, REQUIRED_CHECKS, WHOLE_CHECK,
  confirmationPlan, evaluateMinimums, evidenceEligibility, firstListingPlan, parseEvidence, proposalBlock, proposalSourceCount, reentryObserved, valueDigest,
} from "./listing-review.js";
import { FACT_SELECT, confirmProposal, currentProposal, isReentryEvidence, meaningChanged, proposalAsSubmitted, reentryView, wordingPreview } from "./listing-reentry.js";
import { REENTRY_SELECT, listingSnapshot } from "./listing-snapshot.js";
import {
  WAIT_DEFS, WAIT_SELECT, confirmWait, confirmedWaitRows, currentWaitProposals, evidenceDefOf, removesNote, rowFor, waitBlock, waitDefOf, waitMeaningChanged, waitObserved, waitProposalsAsSubmitted,
  waitSupport, waitView, wordingPreview as waitWordingPreview,
} from "./listing-waits.js";

// Publication review (PRD sections 8 and 9). An authorized listing editor submits the exact draft ID and revision;
// the draft is then IN_REVIEW and locked (the draft service only ever edits DRAFT versions). A designated reviewer
// either requests changes with a reason, which returns the draft to editing at a new revision, or publishes it
// after completing the required checks. Every function takes the caller's transaction and an actor the workspace
// service already verified; each rereads the state it decides on inside that transaction. Participation settings,
// inquiry and application settings and every other program-location row are never read for writing here, so
// publication cannot turn a research listing into a participating one.

const OWN_SUBMISSION = "You submitted these changes, so another designated reviewer must decide them.";
const OWN_PROPOSAL = "You proposed the reentry acceptance in these changes, so another designated reviewer must decide them. A proposal is confirmed only by someone who did not propose it.";
const OWN_WAIT_PROPOSAL = "You proposed a waiting-period value in these changes, so another designated reviewer must decide them. A proposal is confirmed only by someone who did not propose it.";
const OWN_EDIT = "You entered values in these changes (for example the rent or contact details), so another designated reviewer must decide them. Nobody confirms values they entered.";
const OWN_RECORD = "You recorded this program or its location, so another designated reviewer must confirm its identity, location and category and decide this first listing.";
// First listings (a location's first published version, drafted with no base version).
const FIRST_MOVED = "A listing was published for this location after this first listing was started, so it can't go to review or be published as a first listing.";
const FIRST_NEEDS_REENTRY = "A first listing needs reentry acceptance proposed as accepted (or accepted depending on conditions), with its support, before it can be submitted. Propose it in the reentry section above and save.";
const FIRST_NEEDS_CONTACT = "A first listing needs a legitimate contact or source before it can be submitted: add a public phone number or public website, another detail you can support with a source, or current support for a proposal, and save.";
const FIRST_NEEDS_WHOLE = "Confirm the whole listing exactly as shown. A first listing needs it: your confirmation is what starts the listing's 60-day freshness clock if a reviewer publishes it.";
// The people who recorded a first listing's program and program-location: they don't confirm its identity, location and category.
const recordedBy = (place) => [place.createdById, place.program.createdById].filter(Boolean);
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

// The support a proposal gives, in the shape of an evidence record: recorded by the proposer, with a source address only
// for a public source. It is judged by the same rules as any evidence (supportEligibility) wherever it is relied on.
const proposalSupport = (p) => p.supportSourceType && {
  id: p.id, sourceType: p.supportSourceType, title: p.supportTitle, url: PUBLIC_SOURCES.has(p.supportSourceType) ? p.supportUrl : null,
  date: p.supportDatedAt, recordedBy: p.proposedBy?.displayName ?? null,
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
  const first = isFirstListing(open);
  if (open.status === "IN_REVIEW") {
    return { review: { state: "in-review", first, submittedBy: latest?.submittedBy.displayName ?? null, submittedAt: latest?.submittedAt ?? null, groups: (latest?.changedFields ?? []).map((k) => GROUP_LABELS[k]) } };
  }
  const returned = latest?.outcome === "CHANGES_REQUESTED" ? { reason: latest.decisionReason, at: latest.decidedAt } : null;
  const published = await publishedOf(tx, location.id);
  const base = !first && open.baseVersionId && published?.id === open.baseVersionId ? published : null;
  const blockers = [];
  if (first) {
    if (published || await everPublished(tx, location.id)) blockers.push(FIRST_MOVED);
  } else if (!published || !base) blockers.push("The published listing changed after this draft started, so it can't be submitted. It no longer matches the version it was started from.");
  else if (!isFresh(published, now)) blockers.push(OVERDUE_MESSAGE);
  const values = editableValues(open);
  // A first listing's changes are everything it states, measured against an empty listing.
  const groups = first ? changedGroups(EMPTY_VALUES, values) : base ? changedGroups(editableValues(base), values) : [];
  // A reentry acceptance proposal is a change to review, with its own support. One that can't be published (a value
  // that is not a supported acceptance, or support that has aged out) is not submitted at all, and says why.
  const proposal = await currentProposal(tx, open.id);
  // Each waiting-period proposal is a change to review too, with its own support. One whose support has aged out is not
  // submitted at all, and says why. Every state, including Not yet confirmed, can otherwise be submitted.
  const waitProposals = await currentWaitProposals(tx, open.id);
  if (base && !groups.length && !proposal && !waitProposals.length) blockers.push("Nothing to review yet: this draft has no changes from its base version.");
  if (first && !proposal) blockers.push(FIRST_NEEDS_REENTRY);
  // Contact or source (PRD section 8): a stated detail (each needs evidence), or a proposal whose own support still qualifies.
  if (first && !groups.length && !proposalSourceCount([proposal, ...waitProposals], now)) blockers.push(FIRST_NEEDS_CONTACT);
  const block = proposal ? proposalBlock(proposal, now) : null;
  if (block) blockers.push(block);
  const waitBlocks = waitProposals.map((p) => ({ p, block: waitBlock(p, now) }));
  for (const item of waitBlocks) if (item.block) blockers.push(item.block);
  const evidence = await proposalEvidence(tx, open.id);
  // A first listing is provider-managed, and its whole-listing confirmation is required: it is the only valid confirmation.
  const wholeAllowed = first || (Boolean(base) && base.listingType === "PROVIDER_MANAGED");
  return {
    review: {
      state: "draft", first, wholeRequired: first, returned, blockers, wholeAllowed, snapshot: wholeAllowed ? await listingSnapshot(tx, open.id, now) : null,
      groups: [
        ...groups.map((key) => ({ key, label: DRAFT_FIELDS[key], evidence: evidenceView(supports(evidence, key, values[key], now)), lapsed: lapsed(evidence, key, values[key], now) })),
        ...(proposal ? [{ key: REENTRY_GROUP, label: GROUP_LABELS[REENTRY_GROUP], own: true, evidence: block ? null : proposalSupport(proposal), lapsed: null }] : []),
        ...waitBlocks.map(({ p, block: why }) => {
          const group = waitGroupOf(p.activity).group;
          return { key: group, label: GROUP_LABELS[group], own: true, evidence: why || p.state === "UNKNOWN" ? null : waitSupport(p), lapsed: null, resets: p.state === "UNKNOWN" };
        }),
      ],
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

  const first = isFirstListing(draft);
  const published = await publishedOf(tx, location.id);
  if (first) {
    if (published || await everPublished(tx, location.id)) throw changed(`${FIRST_MOVED} Nothing was submitted.`);
  } else {
    if (!published || published.id !== draft.baseVersionId) throw changed("The published listing changed after this draft started. It no longer matches the version it was started from, so it can't be submitted.");
    if (!isFresh(published, now)) throw changed(OVERDUE_MESSAGE);
  }
  const values = editableValues(draft);
  const baseValues = first ? EMPTY_VALUES : editableValues(published);
  const columnGroups = changedGroups(baseValues, values);
  // The reentry acceptance proposal, if the draft has one, is a changed group of its own. Its support is recorded with
  // the proposal, so it needs no evidence entry here, but it is judged again as of now: a proposal that is not a
  // supported acceptance, or whose support has aged out, is never submitted.
  const proposal = await currentProposal(tx, draft.id);
  // A waiting-period proposal is a changed group of its own, one per activity, judged the same way: its support is
  // recorded with the proposal and checked again as of now.
  const waitProposals = await currentWaitProposals(tx, draft.id);
  const groups = [...columnGroups, ...(proposal ? [REENTRY_GROUP] : []), ...waitProposals.map((p) => waitGroupOf(p.activity).group)];
  if (!groups.length) throw changed(first ? `${FIRST_NEEDS_REENTRY} Nothing was submitted.` : "Nothing to review: this draft has no changes from base version " + published.versionNumber + ".");
  if (first && !proposal) throw changed(`${FIRST_NEEDS_REENTRY} Nothing was submitted.`);
  if (first && !columnGroups.length && !proposalSourceCount([proposal, ...waitProposals], now)) throw changed(`${FIRST_NEEDS_CONTACT} Nothing was submitted.`);
  const block = proposal ? proposalBlock(proposal, now) : null;
  if (block) throw changed(`${block} Nothing was submitted.`);
  for (const waitProposal of waitProposals) {
    const waitReason = waitBlock(waitProposal, now);
    if (waitReason) throw changed(`${waitReason} Nothing was submitted.`);
  }

  const recorded = await proposalEvidence(tx, draft.id);
  const missing = columnGroups.filter((key) => !supports(recorded, key, values[key], now));
  const { entries, errors } = parseEvidence(body, missing, now);
  if (body?.attest !== "yes") errors.attest = "Confirm that these changes are accurate and that you are authorized to submit them.";
  // A whole-listing confirmation is a provider's own statement. A research listing has none to give. It confirms
  // the exact version and revision the editor was shown, so it must carry the digest of that read-only snapshot.
  const whole = (first || published.listingType === "PROVIDER_MANAGED") && body?.whole === "yes";
  if (first && !whole) errors.whole = FIRST_NEEDS_WHOLE;
  const snapshot = whole ? await listingSnapshot(tx, draft.id, now) : null;
  if (whole && body?.snapshot !== snapshot.digest) {
    errors.whole = "The listing details shown to you have changed, or were not shown. Read the exact version below, then confirm the whole listing again.";
  }
  if (Object.keys(errors).length) throw new StaffProblem("invalid", "Check the highlighted fields.", errors);

  // Lock the draft first: the same transaction can then only ever submit the exact revision it read.
  const { count } = await tx.listingVersion.updateMany({ where: { id: draft.id, status: "DRAFT", revision: draft.revision }, data: { status: "IN_REVIEW" } });
  if (count !== 1) throw changed("This draft changed while it was being submitted. Nothing was submitted.");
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
    listingVersionId: draft.id, baseVersionId: first ? null : published.id, submittedRevision: draft.revision, submittedById: actor.id, submittedAt: now,
    attestationConfirmed: true, confirmsWholeListing: whole, confirmedSnapshotDigest: whole ? snapshot.digest : null, changedFields: groups,
  } });
  return { number: draft.versionNumber, first, groups: groups.map((key) => GROUP_LABELS[key]) };
}

// ---- Reviewer queue and detail ---------------------------------------------------------------------------------

const PROGRAM_SELECT = {
  id: true, participationStatus: true, inquiriesEnabled: true, applicationsEnabled: true, createdById: true, createdAt: true, createdBy: { select: { displayName: true } },
  location: { select: { city: true, state: true } },
  program: {
    select: {
      id: true, name: true, category: true, createdById: true, createdAt: true, createdBy: { select: { displayName: true } },
      organization: { select: { legalName: true, publicName: true, status: true } },
    },
  },
};
const orgName = (o) => o.publicName ?? o.legalName;

export async function reviewQueue(tx) {
  const row = (s) => ({
    versionId: s.listingVersionId, number: s.listingVersion.versionNumber, program: s.listingVersion.programLocation.program.name,
    organization: orgName(s.listingVersion.programLocation.program.organization),
    city: s.listingVersion.programLocation.location.city, state: s.listingVersion.programLocation.location.state,
    providerManaged: s.listingVersion.listingType === "PROVIDER_MANAGED", first: !s.baseVersionId, submittedBy: s.submittedBy.displayName, submittedAt: s.submittedAt,
    groups: s.changedFields.map((k) => GROUP_LABELS[k]), outcome: s.outcome, decidedAt: s.decidedAt, reason: s.decisionReason,
  });
  const select = {
    listingVersionId: true, baseVersionId: true, outcome: true, submittedAt: true, decidedAt: true, decisionReason: true, changedFields: true, submittedBy: { select: { displayName: true } },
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

// `proposal` and `waits` are the submitted proposals while a submission waits (their support is judged as of `now`).
async function minimumsFor(tx, version, now, proposal, waits = []) {
  const reentry = await tx.listingReentryFact.findUnique({ where: { listingVersionId: version.id }, select: REENTRY_SELECT });
  const evidenceCount = await tx.sourceEvidence.count({ where: { listingVersionId: version.id, withdrawnAt: null } });
  const place = version.programLocation;
  return evaluateMinimums({
    program: place.program, organization: place.program.organization, location: place.location, reentry, reentryProposal: proposal, version, evidenceCount,
    proposalSources: proposalSourceCount([proposal, ...waits], now), now,
  });
}

const observedText = {
  IDENTITY: (o) => `${o.program} · ${o.organization} (${String(o.organizationStatus).toLowerCase()})`,
  ARIZONA_LOCATION: (o) => `${o.city}, ${o.state}`,
  CATEGORY: (o) => (o.category === "SOBER_LIVING" ? "Sober living" : o.category === "TRANSITIONAL_HOUSING" ? "Transitional housing" : "Not recorded"),
  REENTRY_ACCEPTANCE: (o) => `${REENTRY_LABELS[o.acceptance] ?? "Not yet confirmed"}${o.stage === "PROPOSED" ? " (proposed by an editor, not yet confirmed by a reviewer)" : ""}`,
  CONTACT_OR_SOURCE: (o) => [o.publicPhone && "public phone", o.publicWebsite && "public website", o.evidenceRecords && `${o.evidenceRecords} source evidence record${o.evidenceRecords === 1 ? "" : "s"}`,
    o.proposalSources && `current support for ${o.proposalSources} proposed value${o.proposalSources === 1 ? "" : "s"}`].filter(Boolean).join(", ") || "None recorded",
};

// The reviewer's detail lines for the reentry value: its conditions, who recorded it and what supports it.
const reentryLines = (o) => [
  o.conditions && `Conditions: ${o.conditions}`,
  o.stage === "PROPOSED" && `Proposed by ${o.proposedBy ?? "an editor"}; no reviewer has confirmed it yet. Ticking this check confirms exactly this value`,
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
  // A first listing has no base version: its changes are everything it states, measured against an empty listing.
  const first = !latest.baseVersionId;
  const base = first ? null : await tx.listingVersion.findUnique({ where: { id: latest.baseVersionId }, select: { ...SELECT, listingType: true, lastValidConfirmationAt: true } });
  const baseValues = first ? EMPTY_VALUES : editableValues(base);
  const values = editableValues(version);
  const groups = FIELD_ORDER.filter((key) => latest.changedFields.includes(key));
  const edits = await tx.listingDraftEdit.findMany({ where: { listingVersionId: version.id }, select: { fieldKey: true, editedAt: true, editorId: true, editor: { select: { displayName: true } } } });
  const evidence = await proposalEvidence(tx, version.id);
  const copied = await tx.sourceEvidence.findMany({
    where: { listingVersionId: version.id, valueDigest: null, withdrawnAt: null }, select: EVIDENCE_SELECT, orderBy: [{ fieldKey: "asc" }, { id: "asc" }],
  });
  const place = version.programLocation;
  // A first listing can't be published once anything else was published for the location (this version itself, once
  // published, is not "something else").
  const baseMoved = first ? Boolean(published) && published.id !== version.id : !published || published.id !== latest.baseVersionId;
  const overdue = !first && Boolean(published) && !isFresh(published, now);
  // Independent review: nobody decides a submission they made, or one carrying a reentry value they proposed.
  const proposal = latest.changedFields.includes(REENTRY_GROUP) ? await proposalAsSubmitted(tx, version.id, latest.submittedAt) : null;
  const ownProposal = Boolean(proposal) && proposal.proposedById === actor.id;
  // The same for any waiting-period value in the submission.
  const waitDefs = WAIT_DEFS.filter((def) => latest.changedFields.includes(def.group));
  const waitProposals = waitDefs.length ? await waitProposalsAsSubmitted(tx, version.id, latest.submittedAt, waitDefs) : [];
  const ownWait = waitProposals.some((p) => p.proposedById === actor.id);
  // Whoever recorded a first listing's program or location doesn't confirm its identity, location and category.
  const ownRecord = first && recordedBy(place).includes(actor.id);
  // Nor one with a submitted value they entered: the recorded editor of any submitted field group (the rent, contact
  // details, overview or upfront costs), as for the proposals above.
  const ownEdit = edits.some((e) => latest.changedFields.includes(e.fieldKey) && e.editorId === actor.id);
  const own = latest.submittedById === actor.id || ownProposal || ownWait || ownEdit || ownRecord;
  const common = {
    submission: { id: latest.id, revision: latest.submittedRevision, submittedBy: latest.submittedBy.displayName, submittedAt: latest.submittedAt, wholeListing: latest.confirmsWholeListing, outcome: latest.outcome },
    version: { id: version.id, number: version.versionNumber, status: version.status, revision: version.revision, providerManaged: version.listingType === "PROVIDER_MANAGED" },
    place: { program: place.program.name, organization: orgName(place.program.organization), city: place.location.city, state: place.location.state },
    participation: { status: place.participationStatus, inquiries: place.inquiriesEnabled, applications: place.applicationsEnabled },
    first,
    base: base && { number: base.versionNumber, confirmedAt: base.lastValidConfirmationAt },
    // Who recorded a first listing's program and location, and when: the identity, location and category the reviewer confirms.
    recorded: first ? {
      program: { by: place.program.createdBy?.displayName ?? null, at: place.program.createdAt },
      location: { by: place.createdBy?.displayName ?? null, at: place.createdAt },
    } : null,
    current: published && { number: published.versionNumber, confirmedAt: published.lastValidConfirmationAt, expiresAt: freshnessExpiresAt(published) },
    baseMoved, overdue, own,
    ownReason: latest.submittedById === actor.id ? "submission" : ownProposal ? "proposal" : ownWait ? "waits" : ownEdit ? "edits" : ownRecord ? "recorded" : null, history: historyOf(submissions),
  };
  // Once an editor has withdrawn the submission, or discarded the draft, its content is the editor's own work (or
  // closed) and is not shown to a reviewer as current: only the submission record and its history remain.
  if (latest.outcome === "WITHDRAWN" || version.status === "DISCARDED") {
    return { ...common, closed: true, pending: false, canDecide: false };
  }
  // While the submission waits, the reentry proposal is what a publication would confirm, so the minimum judges it (with
  // its support as of now). Once decided, the version's confirmed fact is the record.
  const minimums = await minimumsFor(tx, version, now, pending ? proposal : null, pending ? waitProposals : []);
  const snapshot = await listingSnapshot(tx, version.id, now);
  const wholeOffered = version.listingType === "RESEARCH";
  // The value the proposal would replace is the base version's confirmed fact, exactly as that reviewer recorded it.
  const previousFact = proposal && !first ? await tx.listingReentryFact.findUnique({ where: { listingVersionId: latest.baseVersionId }, select: FACT_SELECT }) : null;
  const statement = proposal ? await tx.listingFact.findUnique({ where: { listingVersionId_factKey: { listingVersionId: version.id, factKey: "REENTRY_ACCEPTANCE" } }, select: { state: true, statement: true } }) : null;
  const reentry = proposal && {
    key: REENTRY_GROUP, label: GROUP_LABELS[REENTRY_GROUP], previous: reentryView(previousFact, "CONFIRMED"), proposed: reentryView(proposal, "PROPOSED"),
    support: proposalSupport(proposal), block: proposalBlock(proposal, now), wording: wordingPreview(statement, previousFact, proposal),
  };
  // For each waiting-period proposal: the value it would replace (the base version's confirmed value, exactly as that
  // reviewer recorded it), the proposal, its support and what participants would read.
  const baseWaitRows = waitProposals.length && !first ? await confirmedWaitRows(tx, latest.baseVersionId) : [];
  const waitFacts = waitProposals.length
    ? await tx.listingFact.findMany({ where: { listingVersionId: version.id, factKey: { in: WAIT_DEFS.map((d) => d.factKey) } }, select: { factKey: true, state: true, statement: true } })
    : [];
  const waits = waitProposals.map((p) => {
    const def = waitDefOf(p.activity);
    const previousRow = rowFor(baseWaitRows, p.activity);
    return {
      key: def.group, label: GROUP_LABELS[def.group], activity: def.activity, previous: waitView(def, previousRow, "CONFIRMED"), proposed: waitView(def, p, "PROPOSED"),
      support: waitSupport(p), block: pending ? waitBlock(p, now) : null, removesNote: removesNote(previousRow, p), meaningChanged: waitMeaningChanged(previousRow, p),
      wording: waitWordingPreview(def, waitFacts.find((f) => f.factKey === def.factKey) ?? null, previousRow, p),
    };
  });
  const planFor = (reviewerWhole) => {
    if (!pending || baseMoved) return null;
    if (first) return firstListingPlan({ confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, now });
    return published
      ? confirmationPlan({ listingType: version.listingType, base: published, confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, reviewerWhole, now })
      : null;
  };
  const shown = (plan) => (plan?.ok ? { at: plan.at, basis: plan.basis, notes: plan.notes } : null);
  // A first listing whose whole-listing confirmation has itself aged out can only be returned.
  const firstExpired = first && Boolean(pending) && !baseMoved && !planFor(false)?.ok;

  return {
    ...common, closed: false, pending: Boolean(pending), firstExpired, firstExpiredMessage: firstExpired ? FIRST_LISTING_EXPIRED : null,
    canDecide: Boolean(pending) && !own && !baseMoved && !overdue && !firstExpired,
    fields: groups.map((key) => {
      const edit = edits.find((e) => e.fieldKey === key);
      const support = supports(evidence, key, values[key], now);
      return {
        key, label: DRAFT_FIELDS[key], base: describe(key, baseValues), proposed: describe(key, values), proposer: edit?.editor.displayName ?? null, proposedAt: edit?.editedAt ?? null,
        evidence: evidenceView(support), lapsed: support ? null : lapsed(evidence, key, values[key], now),
        stale: evidence.filter((row) => row.fieldKey === key && row !== support && !matching(evidence, key, values[key]).includes(row)).length,
      };
    }),
    reentry,
    waits,
    unchangedLabels: [
      ...FIELD_ORDER.filter((key) => !groups.includes(key)).map((key) => DRAFT_FIELDS[key]), ...(reentry ? [] : [GROUP_LABELS[REENTRY_GROUP]]),
      ...WAIT_DEFS.filter((def) => !waits.some((w) => w.activity === def.activity)).map((def) => GROUP_LABELS[def.group]),
    ],
    // Copied evidence is withdrawn on publication when its field changed. For reentry acceptance that means the proposal
    // changes what the value means (acceptance or conditions); new support for the same meaning withdraws nothing.
    copied: copied.map((row) => ({
      ...evidenceView(row), field: evidenceField(row.fieldKey),
      changes: isReentryEvidence(row) ? Boolean(proposal) && meaningChanged(previousFact, proposal)
        : evidenceDefOf(row) ? Boolean(waits.find((w) => w.activity === evidenceDefOf(row).activity)?.meaningChanged)
        : latest.changedFields.includes(row.fieldKey),
    })),
    unknowns: snapshot.unknowns, snapshot,
    minimums: Object.keys(MINIMUM_CHECKS).map((key) => ({
      key, label: MINIMUM_CHECKS[key], met: minimums[key].met, reason: minimums[key].reason, observed: observedText[key](minimums[key].observed),
      lines: key === "REENTRY_ACCEPTANCE" ? reentryLines(minimums[key].observed) : [],
      confirmLabel: key === "REENTRY_ACCEPTANCE" && pending && proposal ? "I confirm this exact proposed value as the listing's reentry acceptance, with the support shown" : null,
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
  // The submitted field groups' recorded editor can't decide them either: a draft in review is locked, so these rows name
  // who entered each submitted value.
  const ownEdit = await tx.listingDraftEdit.findFirst({ where: { listingVersionId: version.id, editorId: actor.id, fieldKey: { in: pending.changedFields } }, select: { id: true } });
  if (ownEdit) throw changed(OWN_EDIT);
  if (!pending.baseVersionId && recordedBy(version.programLocation).includes(actor.id)) throw changed(OWN_RECORD);
  // A draft in review is locked, so the current proposal is the one that was submitted. The editor who proposed it can't
  // be the reviewer who confirms (or returns) it.
  let proposal = null;
  if (pending.changedFields.includes(REENTRY_GROUP)) {
    proposal = await currentProposal(tx, version.id);
    if (!proposal) throw changed("The reentry acceptance proposal these changes name is no longer on the draft. Request changes instead.");
    if (proposal.proposedById === actor.id) throw changed(OWN_PROPOSAL);
  }
  // The same for each waiting-period proposal the submission names: the current one on the locked draft is the one that was
  // submitted, and whoever proposed it can't confirm (or return) it.
  const waits = [];
  const named = WAIT_DEFS.filter((def) => pending.changedFields.includes(def.group));
  if (named.length) {
    const current = await currentWaitProposals(tx, version.id);
    for (const def of named) {
      const found = current.find((p) => p.activity === def.activity);
      if (!found) throw changed("A waiting-period proposal these changes name is no longer on the draft. Request changes instead.");
      if (found.proposedById === actor.id) throw changed(OWN_WAIT_PROPOSAL);
      waits.push(found);
    }
  }
  return { version, pending, proposal, waits };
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
  return { returned: true, number: version.versionNumber, program: version.programLocation.program.name, first: !pending.baseVersionId };
}

// Publishes exactly the reviewed content. Everything the decision depends on is read again here: the submission
// and revision, the published base version (still the one submitted against, and still fresh: an overdue listing
// is refused because reinstatement is not built), the structured minimums, and the evidence for every changed
// field. The reviewer must explicitly record each required check; none is inferred. The old version is
// superseded and this one published in one transaction, with the freshness clock set from a valid confirmation
// and never from the click.
export async function publish(tx, actor, now, form) {
  const { version, pending, proposal, waits } = await pendingFor(tx, actor, form);
  const body = form.body;
  const published = await publishedOf(tx, version.programLocationId);
  // A first listing (no base version) is published only while nothing was ever published for the location, and its
  // freshness clock starts at the provider's whole-listing confirmation, which must itself still be fresh.
  const first = !pending.baseVersionId;
  if (first) {
    if (published || await everPublished(tx, version.programLocationId)) throw changed(`${FIRST_MOVED} Request changes instead.`);
    if (!firstListingPlan({ confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, now }).ok) throw changed(FIRST_LISTING_EXPIRED);
  } else {
    if (!published || published.id !== pending.baseVersionId) throw changed("The published listing changed after these changes were submitted, so they can't be published. Request changes instead.");
    if (!isFresh(published, now)) throw changed(OVERDUE_MESSAGE);
  }

  const values = editableValues(version);
  // The five column groups, each with evidence recorded for its value; the reentry proposal is judged separately, with
  // its own support, as a minimum the reviewer confirms.
  const baseValues = first ? EMPTY_VALUES : editableValues(published);
  const groups = FIELD_ORDER.filter((key) => changedGroups(baseValues, values).includes(key));
  if (groups.join() !== FIELD_ORDER.filter((key) => pending.changedFields.includes(key)).join()) throw changed("The proposed content no longer matches what was submitted. Request changes instead.");
  const evidence = await proposalEvidence(tx, version.id);
  const minimums = await minimumsFor(tx, version, now, proposal, waits);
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
  // A waiting-period proposal's support is judged again as of now, like any evidence: it can age out while a submission waits.
  const waitReasons = waits.map((p) => waitBlock(p, now)).filter(Boolean);
  if (waitReasons.length) errors[CHANGES_CHECK] = [errors[CHANGES_CHECK], ...waitReasons, "Request changes so the editor can record current support."].filter(Boolean).join(" ");
  // A whole-listing review confirms the exact version and revision the reviewer was shown.
  const snapshot = whole ? await listingSnapshot(tx, version.id, now) : null;
  if (whole && body?.snapshot !== snapshot.digest) {
    errors[WHOLE_CHECK] = "The listing details shown to you have changed, or were not shown. Read the exact version on this page, then confirm the whole-listing review again.";
  }
  for (const key of REQUIRED_CHECKS) if (!errors[key] && body?.[`check_${key}`] !== "yes") errors[key] = "Confirm this check to publish.";
  if (Object.keys(errors).length) throw new StaffProblem("invalid", "Check the highlighted fields.", errors);

  const plan = first
    ? firstListingPlan({ confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, now })
    : confirmationPlan({ listingType: version.listingType, base: published, confirmsWholeListing: pending.confirmsWholeListing, submittedAt: pending.submittedAt, reviewerWhole: whole, now });
  if (!plan.ok) throw changed(first ? FIRST_LISTING_EXPIRED : OVERDUE_MESSAGE);

  const observed = {
    ...Object.fromEntries(Object.keys(MINIMUM_CHECKS).map((key) => [key, minimums[key].observed])),
    [CHANGES_CHECK]: {
      ...(first ? { firstListing: true } : {}),
      changed: [...groups, ...(proposal ? [REENTRY_GROUP] : []), ...waits.map((p) => waitGroupOf(p.activity).group)],
      evidence: Object.fromEntries(groups.map((key) => [key, supports(evidence, key, values[key], now).id])),
      ...(proposal ? { reentryProposal: proposal.id } : {}),
      ...(waits.length ? { waitProposals: Object.fromEntries(waits.map((p) => [p.activity, waitObserved(p)])) } : {}),
    },
    ...(whole ? { [WHOLE_CHECK]: { baseVersion: published.versionNumber, reviewedAt: now.toISOString(), revision: version.revision, snapshotDigest: snapshot.digest } } : {}),
  };
  await tx.listingReviewCheck.createMany({
    data: [...REQUIRED_CHECKS, ...(whole ? [WHOLE_CHECK] : [])].map((key) => ({ submissionId: pending.id, checkKey: key, reviewerId: actor.id, checkedAt: now, observed: observed[key] })),
  });

  // A first listing replaces nothing; any other publication supersedes the version it was based on.
  if (!first) {
    const superseded = await tx.listingVersion.updateMany({ where: { id: published.id, status: "PUBLISHED" }, data: { status: "SUPERSEDED" } });
    if (superseded.count !== 1) throw changed("The published listing changed while this was being decided. Nothing was published.");
  }
  const live = await tx.listingVersion.updateMany({
    where: { id: version.id, status: "IN_REVIEW", revision: pending.submittedRevision },
    data: { status: "PUBLISHED", reviewedById: actor.id, reviewedAt: now, publishedById: actor.id, publishedAt: now, lastValidConfirmationAt: plan.at },
  });
  if (live.count !== 1) throw changed("These changes changed while they were being decided. Nothing was published.");

  // The proposal becomes the version's confirmed reentry fact only here, with the deciding reviewer and the decision time,
  // and the public wording follows the confirmed value when what it means changes. The earlier confirmed value and
  // wording stay on the superseded version.
  const wording = proposal
    ? await confirmProposal(tx, version, proposal, first ? null : await tx.listingReentryFact.findUnique({ where: { listingVersionId: published.id }, select: FACT_SELECT }), actor, now)
    : null;

  // Each waiting-period proposal likewise becomes the version's confirmed wait for its activity only here, with the deciding
  // reviewer, the decision time and the proposal's support, and the public timing statement follows the confirmed value when
  // what it means changes. The earlier confirmed values and statements stay on the superseded version.
  const confirmedWaits = [];
  for (const waitProposal of waits) {
    const previous = first ? null : await tx.listingWaitPeriod.findUnique({
      where: { listingVersionId_activity: { listingVersionId: published.id, activity: waitProposal.activity } }, select: WAIT_SELECT,
    });
    confirmedWaits.push(await confirmWait(tx, version, waitDefOf(waitProposal.activity), waitProposal, previous, actor, now));
  }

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
  return {
    number: version.versionNumber, program: version.programLocation.program.name, basis: plan.basis, at: plan.at, previous: first ? null : published.versionNumber, first,
    reentry: proposal ? { acceptance: proposal.acceptance, statement: wording.statement } : null,
    waits: confirmedWaits,
  };
}

export { CHECK_LABELS };
