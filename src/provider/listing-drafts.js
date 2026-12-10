import { StaffProblem, changed, denied, idPattern } from "../staff/common.js";
import { FIELD_KEYS, DRAFT_FIELDS, GROUP_LABELS, REENTRY_GROUP, columnsFrom, editableValues, changedGroups, formStrings, describe, parseForm, weeklyPreview } from "./listing-draft.js";
import { currentProposal, parseReentry, reentryPanel, saveProposal } from "./listing-reentry.js";
import { confirmedWaitRows, currentWaitProposals, parseWaits, saveWaitProposals, waitPanel } from "./listing-waits.js";

// Listing drafts (PRD sections 8 and 9). A draft is a ListingVersion in DRAFT status, copied from the published
// version it started from, so facts and provenance are preserved and a draft is never a partial listing. The
// public catalog reads only PUBLISHED versions, so a draft is invisible to search, profiles and comparison. A draft
// never carries publication, review or confirmation dates (database CHECKs), and nothing here touches the
// program-location, its participation settings or the published version.
//
// Every function takes the caller's transaction and an actor already verified for the program (workspaces.js
// context), and runs inside the same transaction as its writes.

// Tables holding rows that belong to one listing version, and the Prisma delegate for each. A draft copies all
// of them from its base. A test compares this list with the database so a future per-version table cannot be
// silently left out of drafts.
export const COPIED_VERSION_TABLES = Object.freeze({
  listing_facts: "listingFact", listing_wait_periods: "listingWaitPeriod", listing_family_facts: "listingFamilyFact",
  listing_employment_facts: "listingEmploymentFact", listing_transport_facts: "listingTransportFact",
  listing_accessibility_facts: "listingAccessibilityFact", listing_aid_facts: "listingAidFact", listing_reentry_facts: "listingReentryFact", source_evidence: "sourceEvidence",
});
// Per-version tables that are deliberately NOT copied: attribution and review history belong to one draft. A reentry
// acceptance proposal is one editor's unconfirmed proposal for one draft: a new draft carries the published version's
// confirmed value (listing_reentry_facts, copied above) and never a proposal.
// A waiting-period proposal is the same: an editor's unconfirmed proposal for one activity of one draft, never copied.
export const UNCOPIED_VERSION_TABLES = Object.freeze(["listing_draft_edits", "listing_lifecycle_events", "listing_reentry_proposals", "listing_submissions", "listing_wait_proposals"]);

export const SELECT = {
  id: true, versionNumber: true, status: true, listingType: true, revision: true, baseVersionId: true,
  summary: true, publicPhone: true, publicWebsite: true,
  recurringCostState: true, recurringCostMinCents: true, recurringCostMaxCents: true, recurringBillingPeriod: true, recurringCostBasis: true, recurringCostNote: true,
  upfrontCostState: true, upfrontCostCents: true, upfrontCostNote: true,
  createdAt: true, createdBy: { select: { displayName: true } }, lastEditedAt: true, lastEditedBy: { select: { displayName: true } },
};
const PUBLISHED_SELECT = { ...SELECT, intakeStatus: true, reviewedAt: true, publishedAt: true, lastValidConfirmationAt: true };

// The program-location the URL names, if it belongs to the authorized program. One uniform denial otherwise.
export async function locationFor(tx, program, locationId) {
  if (!idPattern.test(locationId)) throw denied();
  const row = await tx.programLocation.findFirst({
    where: { id: locationId, programId: program.id },
    select: { id: true, location: { select: { city: true, state: true } } },
  });
  if (!row) throw denied();
  return { id: row.id, city: row.location.city, state: row.location.state };
}

export const publishedOf = (tx, programLocationId) => tx.listingVersion.findFirst({ where: { programLocationId, status: "PUBLISHED" }, select: PUBLISHED_SELECT });
export const openOf = (tx, programLocationId) => tx.listingVersion.findFirst({ where: { programLocationId, status: { in: ["DRAFT", "IN_REVIEW"] } }, select: SELECT });

// ---- First listings ---------------------------------------------------------------------------------------------
//
// A program-location that has never had a published version gets its FIRST listing through the same draft, submission
// and review workflow, as a DRAFT version with no base version. Its values start from an empty listing: no overview, no
// contact details and every cost Not yet confirmed (never zero), with no facts, sources or confirmed values. A detail the
// editor leaves out stays Not yet confirmed when it is published. Once any version was published (or superseded or
// unpublished), a location only ever gets revision drafts copied from the published version; the database refuses a
// first-listing draft for it (migration 20261220120000).
export const EMPTY_VALUES = Object.freeze(editableValues({}));
export const isFirstListing = (version) => Boolean(version) && !version.baseVersionId;
const EVER_PUBLISHED = ["PUBLISHED", "SUPERSEDED", "UNPUBLISHED"];
export const everPublished = async (tx, programLocationId) => (await tx.listingVersion.count({ where: { programLocationId, status: { in: EVER_PUBLISHED } } })) > 0;
// The values a draft's changes are measured against: its base version's, or an empty listing for a first listing.
export async function baseValuesOf(tx, draft) {
  if (!draft.baseVersionId) return EMPTY_VALUES;
  return editableValues(await tx.listingVersion.findUnique({ where: { id: draft.baseVersionId }, select: SELECT }));
}

// What the listing page shows for each location: whether a draft is open.
export async function draftSummary(tx, programLocationId) {
  const open = await openOf(tx, programLocationId);
  if (!open) return null;
  const latest = await tx.listingSubmission.findFirst({ where: { listingVersionId: open.id }, orderBy: { submittedRevision: "desc" }, select: { outcome: true } });
  return {
    status: open.status, number: open.versionNumber, first: isFirstListing(open), lastEditedAt: open.lastEditedAt, lastEditedBy: open.lastEditedBy?.displayName ?? null,
    changesRequested: open.status === "DRAFT" && latest?.outcome === "CHANGES_REQUESTED",
    withdrawn: open.status === "DRAFT" && latest?.outcome === "WITHDRAWN",
  };
}

// The draft page: the published version (for comparison), the open draft, its form values and, field by field,
// what is proposed, by whom and when.
export async function draftPage(tx, location, now) {
  const published = await publishedOf(tx, location.id);
  const open = await openOf(tx, location.id);
  // A version in review is shown read-only: its proposed changes can be read but not edited.
  const draft = open ?? null;
  // With nothing published and nothing ever published, the location's first listing can be started.
  const neverPublished = !published && !(await everPublished(tx, location.id));
  const result = {
    location, inReview: open?.status === "IN_REVIEW",
    published: published && { number: published.versionNumber, providerManaged: published.listingType === "PROVIDER_MANAGED", confirmedAt: published.lastValidConfirmationAt, reviewedAt: published.reviewedAt },
    draft: null, fields: [], values: null, canStart: !open && Boolean(published), canStartFirst: !open && neverPublished, first: open ? isFirstListing(open) : neverPublished,
  };
  if (!draft) return result;

  const base = draft.baseVersionId ? await tx.listingVersion.findUnique({ where: { id: draft.baseVersionId }, select: SELECT }) : null;
  const edits = await tx.listingDraftEdit.findMany({ where: { listingVersionId: draft.id }, select: { fieldKey: true, editedAt: true, editor: { select: { displayName: true } } } });
  const editFor = new Map(edits.map((e) => [e.fieldKey, e]));
  const saved = editableValues(draft);
  // A first listing's details are measured against an empty listing: everything the editor entered is a proposed value.
  const from = base ? editableValues(base) : EMPTY_VALUES;
  const differing = new Set(changedGroups(from, saved));
  // The reentry value is proposed, never edited in place: the last confirmed value the draft carries, the current
  // proposal (its editor, time and support) and what would be published if it were confirmed.
  const { strings: reentryForm, ...reentry } = await reentryPanel(tx, draft, now);
  result.reentry = reentry;
  // The four waiting periods are proposed the same way: the last confirmed value each carries, the current proposal and
  // what would be published if a reviewer confirmed it.
  const { strings: waitForm, waits } = await waitPanel(tx, draft, now);
  result.waits = waits;
  result.values = draft.status === "DRAFT" ? { ...formStrings(saved), ...reentryForm, ...waitForm } : null;
  result.weekly = draft.status === "DRAFT" ? weeklyPreview(saved) : null;
  result.fields = FIELD_KEYS.map((key) => {
    const edit = editFor.get(key);
    return {
      key, label: DRAFT_FIELDS[key], proposed: differing.has(key), base: describe(key, from), draft: describe(key, saved),
      editor: differing.has(key) ? edit?.editor.displayName ?? null : null, editedAt: differing.has(key) ? edit?.editedAt ?? null : null,
    };
  });
  result.draft = {
    id: draft.id, status: draft.status, number: draft.versionNumber, revision: draft.revision, startedBy: draft.createdBy?.displayName ?? null, startedAt: draft.createdAt,
    lastEditedBy: draft.lastEditedBy?.displayName ?? null, lastEditedAt: draft.lastEditedAt,
    baseNumber: base?.versionNumber ?? null, first: isFirstListing(draft),
    // The published version moved on after this draft started (a later review step handles that).
    publishedMovedTo: published && draft.baseVersionId && published.id !== draft.baseVersionId ? published.versionNumber : null,
    changedCount: differing.size + (reentry.proposal ? 1 : 0) + waits.filter((w) => w.proposal).length,
  };
  return result;
}

const rowData = ({ id, listingVersionId, createdAt, updatedAt, ...rest }, draftId) => ({
  // A null optional value (including JSON) is simply left out so the column takes its default of NULL.
  ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== null)), listingVersionId: draftId,
});

// Starts the one draft for a program-location from its published version, copying its content, facts and
// provenance. A second start, however simultaneous, is refused by the open-draft index and reported as a conflict.
// `kind` is what the editor's page offered: "first" starts a location's first listing (startFirstDraft); anything else
// starts a revision draft from the published version, as before.
export async function startDraft(tx, actor, location, now, kind = "revision") {
  if (kind === "first") return startFirstDraft(tx, actor, location, now);
  const open = await openOf(tx, location.id);
  if (open) throw changed(open.status === "DRAFT" ? "A draft for this listing already exists. Open it to continue." : "This listing already has changes in review.");
  const base = await publishedOf(tx, location.id);
  if (!base) throw changed("There is no published listing to start a draft from.");
  const { _max } = await tx.listingVersion.aggregate({ where: { programLocationId: location.id }, _max: { versionNumber: true } });
  const draft = await tx.listingVersion.create({
    data: {
      programLocationId: location.id, versionNumber: (_max.versionNumber ?? 0) + 1, listingType: base.listingType, status: "DRAFT",
      intakeStatus: base.intakeStatus, ...columnsFrom(editableValues(base)),
      baseVersionId: base.id, revision: 1, createdById: actor.id, createdAt: now, lastEditedById: actor.id, lastEditedAt: now,
    },
    select: { id: true },
  });
  for (const [table, delegate] of Object.entries(COPIED_VERSION_TABLES)) {
    // Withdrawn evidence no longer applies to the base version's content, so it is not carried forward. Copied
    // evidence never keeps a value digest: only evidence recorded for this draft's own proposal can certify it.
    const where = table === "source_evidence" ? { listingVersionId: base.id, withdrawnAt: null } : { listingVersionId: base.id };
    const rows = await tx[delegate].findMany({ where });
    const data = rows.map((row) => (table === "source_evidence" ? { ...rowData(row, draft.id), valueDigest: undefined } : rowData(row, draft.id)));
    if (data.length) await tx[delegate].createMany({ data });
  }
  return { number: (_max.versionNumber ?? 0) + 1 };
}

// Starts a location's first listing: a provider-managed DRAFT with no base version and empty values, nothing copied. Only
// while the location has never been published; otherwise the page that offered it is stale, and the existing revision
// workflow applies. Nothing about the location, its participation or its channels is touched.
export async function startFirstDraft(tx, actor, location, now) {
  const open = await openOf(tx, location.id);
  if (open) throw changed(open.status === "DRAFT" ? "A draft for this listing already exists. Open it to continue." : "This listing already has changes in review.");
  if (await everPublished(tx, location.id)) {
    throw changed("This location already has a published listing, so a first listing can't be started. Start a draft from the published version instead.");
  }
  const { _max } = await tx.listingVersion.aggregate({ where: { programLocationId: location.id }, _max: { versionNumber: true } });
  const number = (_max.versionNumber ?? 0) + 1;
  await tx.listingVersion.create({
    data: {
      programLocationId: location.id, versionNumber: number, listingType: "PROVIDER_MANAGED", status: "DRAFT", intakeStatus: "UNKNOWN",
      ...columnsFrom(EMPTY_VALUES), baseVersionId: null, revision: 1, createdById: actor.id, createdAt: now, lastEditedById: actor.id, lastEditedAt: now,
    },
    select: { id: true },
  });
  return { number, first: true };
}

// Saves the editor's values to the open draft. The draft's revision is a compare-and-set token: a save made from
// a page older than the latest saved change loses with a conflict and writes nothing, so nobody silently
// overwrites a colleague. Attribution is recorded for each field group whose value now differs from the base
// version (and removed when it is changed back), and only for the groups this save actually changed.
export async function saveDraft(tx, actor, location, now, { draftId, revision, body, resolving }) {
  const draft = await tx.listingVersion.findFirst({ where: { programLocationId: location.id, status: "DRAFT" }, select: { ...SELECT, id: true } });
  if (!draft) {
    const open = await openOf(tx, location.id);
    throw changed(open ? "These changes are in review and locked against editing. Nothing was saved." : "This listing no longer has an open draft.");
  }
  // The form names the exact draft it was built from. A missing, malformed, other-location or replaced draft ID
  // (the form's draft was closed and a new one started) never writes, even if the revision number matches.
  if (typeof draftId !== "string" || !idPattern.test(draftId) || draftId.toLowerCase() !== draft.id) {
    throw changed("The draft this form was opened for is no longer the open draft for this listing. A different draft is open now. Nothing was saved.");
  }
  if (typeof revision !== "string" || !/^[1-9]\d{0,8}$/.test(revision) || Number(revision) !== draft.revision) {
    throw changed("This draft was saved by someone else after you opened it. Nothing was saved.");
  }
  const { values, errors } = parseForm(body);
  // The reentry section proposes, clears or changes the editor's proposal (never a confirmed fact). A form without the
  // section leaves the proposal alone; a section equal to the saved proposal is unchanged.
  const proposal = await currentProposal(tx, draft.id);
  const reentry = parseReentry(body, now, proposal);
  // Each waiting period is proposed, cleared or changed the same way, one section per activity.
  const waitSections = parseWaits(body, now, await currentWaitProposals(tx, draft.id), await confirmedWaitRows(tx, draft.id));
  Object.assign(errors, reentry.errors ?? {}, waitSections.errors);
  if (resolving && body?.overwrite !== "yes") errors.overwrite = "Confirm that you reviewed the newer saved changes and want to replace them.";
  if (values === null || Object.keys(errors).length) throw new StaffProblem("invalid", "Check the highlighted fields.", errors);

  const current = editableValues(draft);
  const edited = changedGroups(current, values);
  const reentryEdited = reentry.present && !reentry.unchanged;
  if (!edited.length && !reentryEdited && !waitSections.edited.length) return { unchanged: true, number: draft.versionNumber, revision: draft.revision, first: isFirstListing(draft) };

  const baseValues = await baseValuesOf(tx, draft);
  const next = draft.revision + 1;
  const { count } = await tx.listingVersion.updateMany({
    where: { id: draft.id, status: "DRAFT", revision: draft.revision },
    data: { ...columnsFrom(values), revision: next, lastEditedById: actor.id, lastEditedAt: now },
  });
  if (count !== 1) throw changed("This draft was saved by someone else after you opened it. Nothing was saved.");

  for (const key of edited) {
    const matchesBase = !changedGroups({ [key]: baseValues[key] }, { [key]: values[key] }).length;
    if (matchesBase) {
      await tx.listingDraftEdit.deleteMany({ where: { listingVersionId: draft.id, fieldKey: key } });
    } else {
      await tx.listingDraftEdit.upsert({
        where: { listingVersionId_fieldKey: { listingVersionId: draft.id, fieldKey: key } },
        create: { listingVersionId: draft.id, fieldKey: key, editorId: actor.id, editedAt: now, revision: next },
        update: { editorId: actor.id, editedAt: now, revision: next },
      });
    }
  }
  // The proposal row is written in the same transaction and at the same revision as the rest of the save, so a
  // competing save cannot leave the draft's values and its proposal from different revisions.
  if (reentryEdited) await saveProposal(tx, actor, draft, proposal, reentry, now, next);
  await saveWaitProposals(tx, actor, draft, waitSections.parsed, waitSections.edited, now, next);
  return {
    unchanged: false, number: draft.versionNumber, revision: next, first: isFirstListing(draft),
    groups: [...edited, ...(reentryEdited ? [REENTRY_GROUP] : []), ...waitSections.edited.map((def) => def.group)].map((key) => GROUP_LABELS[key]),
  };
}
