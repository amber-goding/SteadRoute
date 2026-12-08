// Reentry acceptance proposals in a listing draft (PRD sections 8, 9 and 23).
//
// An authorized listing editor may propose a draft's reentry acceptance as an explicit typed value (UNKNOWN, ACCEPTS,
// ACCEPTS_WITH_CONDITIONS or DOES_NOT_ACCEPT) with its conditions and what supports it. The value is typed by choosing
// it; nothing here ever reads prose to decide acceptance, and a reviewed profile statement is never converted into one.
//
// A proposal is not a fact. It lives in listing_reentry_proposals, attributed to the editor who entered it and the time,
// with no reviewer columns, apart from the reviewer-confirmed value in listing_reentry_facts that the draft carried
// forward from its base version. Saving a proposal therefore never assigns a reviewer identity, never touches the
// confirmed value and never touches the published version. When a designated reviewer who did not propose it publishes
// the submission naming it, confirmProposal writes the confirmed value with that reviewer and the decision time, and the
// public wording that goes with it, in the same transaction as the publication.
//
// Every function takes the caller's transaction and an actor the workspace service already verified as a listing editor
// for the program (or, for confirmProposal, the designated reviewer deciding), and reads the state it decides on inside it.
import { StaffProblem } from "../staff/common.js";
import { REENTRY_GROUP } from "./listing-draft.js";
import {
  CONDITIONS_LIMIT, EVIDENCE_PARTS, EVIDENCE_TYPES, REENTRY_LABELS, evidenceFieldName, parseEvidence, proposalBlock, supportEligibility,
} from "./listing-review.js";

// The form fields of the reentry section of the draft form. The support fields reuse the evidence field names of any
// changed group, so the same entry rules and messages apply.
export const CHOICE = "reentryChoice";
export const CONDITIONS = "reentryConditions";
export const KEEP = "KEEP";
export const supportName = (part) => evidenceFieldName(REENTRY_GROUP, part);
export const REENTRY_FORM_NAMES = Object.freeze([CHOICE, CONDITIONS, ...EVIDENCE_PARTS.map(supportName)]);
export const REENTRY_CHOICES = Object.freeze(Object.keys(REENTRY_LABELS));
const STATED = Object.freeze(["ACCEPTS", "ACCEPTS_WITH_CONDITIONS", "DOES_NOT_ACCEPT"]);
// The form's error names in page order, for the error summary.
export const REENTRY_ERROR_ORDER = Object.freeze([CHOICE, CONDITIONS, ...EVIDENCE_PARTS.map(supportName)]);

export const PROPOSAL_SELECT = {
  id: true, acceptance: true, conditions: true, supportSourceType: true, supportTitle: true, supportUrl: true, supportDatedAt: true,
  proposedAt: true, revision: true, withdrawnAt: true, proposedById: true, proposedBy: { select: { id: true, displayName: true } },
};
export const FACT_SELECT = {
  acceptance: true, conditions: true, reviewedAt: true, supportSourceType: true, supportTitle: true, supportUrl: true, supportDatedAt: true,
  reviewedBy: { select: { displayName: true } },
};

// The one current proposal of a version, if any (a draft has at most one: the database allows one current row).
export const currentProposal = (tx, versionId) => tx.listingReentryProposal.findFirst({ where: { listingVersionId: versionId, withdrawnAt: null }, select: PROPOSAL_SELECT });

// The proposal a submission was made with: the one that was current when it was submitted, even if the editor has since
// replaced or cleared it after a return for changes. Used to show an earlier submission as it was submitted.
export const proposalAsSubmitted = (tx, versionId, submittedAt) => tx.listingReentryProposal.findFirst({
  where: { listingVersionId: versionId, proposedAt: { lte: submittedAt }, OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: submittedAt } }] },
  orderBy: [{ proposedAt: "desc" }, { id: "desc" }], select: PROPOSAL_SELECT,
});

// ---- Dates and strings ---------------------------------------------------------------------------------------------

// The Arizona calendar day (UTC-7, no daylight saving time) of an instant, as YYYY-MM-DD: the form's date format.
export const phoenixDay = (date) => new Date(+date - 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

const oneLine = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "");
// Control characters (a line break included) and the bidirectional overrides that can disguise text, by code point.
const UNSAFE_RANGES = [[0x00, 0x1f], [0x7f, 0x7f], [0x202a, 0x202e], [0x2066, 0x2069]];
const unsafe = (text) => Array.from(text).some((ch) => UNSAFE_RANGES.some(([low, high]) => ch.codePointAt(0) >= low && ch.codePointAt(0) <= high));

// The form strings for a proposal, or the "keep the confirmed value" state when there is none.
export function reentryStrings(proposal) {
  return {
    [CHOICE]: proposal ? proposal.acceptance : KEEP,
    [CONDITIONS]: proposal?.conditions ?? "",
    [supportName("type")]: proposal?.supportSourceType ?? "",
    [supportName("title")]: proposal?.supportTitle ?? "",
    [supportName("url")]: proposal?.supportUrl ?? "",
    [supportName("date")]: proposal?.supportDatedAt ? phoenixDay(proposal.supportDatedAt) : "",
  };
}

// What was typed in the reentry section, as safe strings for redisplay (never trusted, never interpreted).
export function echoReentry(body) {
  const out = {};
  for (const name of REENTRY_FORM_NAMES) {
    const value = body?.[name];
    out[name] = typeof value === "string" ? value.slice(0, name === CONDITIONS ? CONDITIONS_LIMIT + 140 : 540) : "";
  }
  return out;
}

// Whether the typed reentry section differs from the saved draft's, for the stale-save comparison. A form with no reentry
// section leaves the proposal alone, so it has nothing to compare.
export const reentryDiffers = (saved, typed) => typed?.[CHOICE] !== undefined && REENTRY_FORM_NAMES.some((name) => (saved?.[name] ?? "") !== (typed?.[name] ?? ""));

// The reentry section as lines for the stale-save comparison: what the editor typed, or what is saved.
export function describeReentryStrings(strings) {
  const choice = strings?.[CHOICE];
  if (!choice || choice === KEEP) return ["No proposal. The last confirmed value stays."];
  const lines = [REENTRY_LABELS[choice] ?? "Not a listed value"];
  if (strings[CONDITIONS]) lines.push(`Conditions: ${strings[CONDITIONS]}`);
  const support = [EVIDENCE_TYPES[strings[supportName("type")]], strings[supportName("title")], strings[supportName("url")], strings[supportName("date")] && `dated ${strings[supportName("date")]}`].filter(Boolean).join(" | ");
  if (support) lines.push(`Support: ${support}`);
  return lines;
}

// ---- Reading the form ----------------------------------------------------------------------------------------------

// Parses the reentry section of the draft form. A form with no reentry section at all (no choice field) leaves the
// proposal alone: only an explicit choice proposes, clears or changes it. A section identical to the saved proposal is
// unchanged and is not validated again, so a proposal whose support has since aged out does not stop an editor saving
// other changes (the submit step and the reviewer's decision judge the support again). Returns
//   { present: false }                                       no reentry section in the form
//   { present: true, unchanged: true }                       the section equals the saved proposal
//   { present: true, errors, proposal }                      errors keyed by form field name; proposal is null to keep
//                                                            the confirmed value (clearing any proposal) or the new value
export function parseReentry(body, now, current) {
  const choiceRaw = body?.[CHOICE];
  if (choiceRaw === undefined) return { present: false };
  const errors = {};
  const typed = {};
  for (const name of REENTRY_FORM_NAMES) {
    const value = body?.[name];
    if (value === undefined) typed[name] = "";
    else if (typeof value !== "string") { typed[name] = ""; errors[name] = "Enter a single value."; }
    else typed[name] = oneLine(value);
  }
  const saved = reentryStrings(current);
  if (!Object.keys(errors).length && REENTRY_FORM_NAMES.every((name) => typed[name] === saved[name])) return { present: true, unchanged: true };

  const choice = typed[CHOICE];
  if (!errors[CHOICE] && choice !== KEEP && !REENTRY_CHOICES.includes(choice)) errors[CHOICE] = "Choose one of the listed values, or keep the last confirmed value.";
  const conditions = typed[CONDITIONS];
  // A value that carries nothing (keeping the confirmed value, or Not yet confirmed) has no conditions or support. When a
  // saved proposal is cleared or replaced by one, the fields still hold that proposal's own entries, and those are set
  // aside with it. Anything newly typed there is refused, not silently dropped.
  const stray = [CONDITIONS, ...EVIDENCE_PARTS.map(supportName)].some((name) => typed[name] !== "" && typed[name] !== saved[name]);

  if (!errors[CHOICE] && (choice === KEEP || choice === "UNKNOWN") && stray) {
    errors[CHOICE] = choice === KEEP
      ? "You chose to keep the last confirmed value, so there is no proposal to support. Clear the conditions and support below, or choose a value to propose."
      : "A value that is not yet confirmed has no conditions or support. Clear them below, or choose another value.";
  }
  if (!errors[CHOICE] && STATED.includes(choice)) {
    if (choice === "ACCEPTS_WITH_CONDITIONS") {
      if (!errors[CONDITIONS] && !conditions) errors[CONDITIONS] = "State the conditions. They are shown to participants as written once this is published.";
      else if (!errors[CONDITIONS] && Array.from(conditions).length > CONDITIONS_LIMIT) errors[CONDITIONS] = `Use ${CONDITIONS_LIMIT} characters or fewer.`;
      else if (!errors[CONDITIONS] && unsafe(conditions)) errors[CONDITIONS] = "Enter the conditions on one line, without control characters.";
    } else if (conditions) {
      errors[CONDITIONS] = "Conditions apply only to “accepts, depending on conditions”. Clear them, or choose that value.";
    }
    // Support is mandatory for every stated value: the same entry rules as the evidence for any changed field.
    const parsed = parseEvidence(body, [REENTRY_GROUP], now);
    for (const [name, message] of Object.entries(parsed.errors)) if (!errors[name]) errors[name] = message;
    if (!Object.keys(errors).length) {
      const entry = parsed.entries[REENTRY_GROUP];
      return {
        present: true,
        errors,
        proposal: {
          acceptance: choice, conditions: choice === "ACCEPTS_WITH_CONDITIONS" ? conditions : null,
          supportSourceType: entry.sourceType, supportTitle: entry.sourceTitle, supportUrl: entry.sourceUrl, supportDatedAt: entry.at,
        },
      };
    }
    return { present: true, errors, proposal: null };
  }
  if (Object.keys(errors).length) return { present: true, errors, proposal: null };
  if (choice === "UNKNOWN") return { present: true, errors, proposal: { acceptance: "UNKNOWN", conditions: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null } };
  return { present: true, errors, proposal: null };
}

// Writes the editor's change to the reentry proposal in the saving transaction: the current proposal (if any) is
// withdrawn and kept, and a new current one is written with the actual editor and time, or none when the editor chose to
// keep the confirmed value. Returns whether anything changed.
export async function saveProposal(tx, actor, draft, current, parsed, now, revision) {
  if (!parsed.present || parsed.unchanged) return false;
  if (current) await tx.listingReentryProposal.update({ where: { id: current.id }, data: { withdrawnAt: now } });
  if (parsed.proposal) {
    await tx.listingReentryProposal.create({ data: { listingVersionId: draft.id, ...parsed.proposal, proposedById: actor.id, proposedAt: now, revision } });
  }
  return true;
}

// ---- Public wording ------------------------------------------------------------------------------------------------

// The public reentry statement that goes with a typed value, from fixed wording and the stated conditions, never from
// anything an editor typed freely beyond the conditions themselves. Only a value that can be published has wording.
export function publicReentryWording({ acceptance, conditions }) {
  if (acceptance === "ACCEPTS") return { state: "CONFIRMED", statement: "Accepts people returning from incarceration" };
  if (acceptance === "ACCEPTS_WITH_CONDITIONS" && conditions) {
    return { state: "CONDITIONAL", statement: `Accepts people returning from incarceration, depending on these conditions: ${conditions}` };
  }
  return null;
}

// Whether publishing the proposal changes what the typed value MEANS (acceptance or conditions) compared with the
// confirmed value it replaces. Only then is the public wording rewritten; a new support source alone leaves the earlier
// reviewed wording exactly as it was.
export const meaningChanged = (confirmed, proposal) =>
  (confirmed?.acceptance ?? "UNKNOWN") !== proposal.acceptance || (confirmed?.conditions ?? null) !== (proposal.conditions ?? null);

// The statement the draft's version shows participants for reentry acceptance today, and what it would show if the
// proposal were published (the same statement when the meaning does not change).
export function wordingPreview(fact, confirmed, proposal) {
  const now = fact && (fact.state === "CONFIRMED" || fact.state === "CONDITIONAL") && fact.statement?.trim() ? fact.statement.trim() : null;
  if (!proposal) return { current: now, afterPublication: now, changes: false };
  const wording = publicReentryWording(proposal);
  const changes = Boolean(wording) && meaningChanged(confirmed, proposal);
  return { current: now, afterPublication: changes ? wording.statement : now, changes };
}

// Source evidence for the reentry acceptance field. Evidence for the public wording is keyed by its fact topic and
// evidence for an editable group by the group's name; both are this one field.
export const REENTRY_EVIDENCE_KEYS = Object.freeze(["REENTRY_ACCEPTANCE", REENTRY_GROUP]);
export const isReentryEvidence = (row) => REENTRY_EVIDENCE_KEYS.includes(row.fieldKey);

// Withdraws, from the version being published, the copied source evidence that supported the reentry value it replaces:
// it describes the previous meaning and must not certify the new one on the public profile or in later drafts. The rows
// are the new version's own copies, so the superseded version keeps its evidence untouched, and the rows themselves are
// kept for history (withdrawn, never deleted). Evidence recorded for an editor's own proposal is not here: a proposal's
// support stays with the proposal and is never public.
export const retireSupersededEvidence = (tx, version, now) => tx.sourceEvidence.updateMany({
  where: { listingVersionId: version.id, valueDigest: null, withdrawnAt: null, fieldKey: { in: REENTRY_EVIDENCE_KEYS } }, data: { withdrawnAt: now },
});

// Confirms the proposal as the version's reentry fact, with the deciding reviewer and the decision time, rewrites the
// public wording when the meaning changes, and then withdraws the copied evidence for the previous meaning. When only the
// support changes, the meaning (and so the wording and its evidence) is unchanged and nothing is withdrawn. Runs inside
// the publishing transaction, after every check has passed.
export async function confirmProposal(tx, version, proposal, confirmed, reviewer, now) {
  const data = {
    acceptance: proposal.acceptance, conditions: proposal.conditions, supportSourceType: proposal.supportSourceType, supportTitle: proposal.supportTitle,
    supportUrl: proposal.supportUrl, supportDatedAt: proposal.supportDatedAt, reviewedById: reviewer.id, reviewedAt: now,
  };
  await tx.listingReentryFact.upsert({ where: { listingVersionId: version.id }, update: data, create: { listingVersionId: version.id, ...data } });
  const wording = publicReentryWording(proposal);
  if (!wording) throw new StaffProblem("changed", "This proposal has no publishable reentry wording. Nothing was published.");
  if (meaningChanged(confirmed, proposal)) {
    await tx.listingFact.upsert({
      where: { listingVersionId_factKey: { listingVersionId: version.id, factKey: "REENTRY_ACCEPTANCE" } },
      update: wording, create: { listingVersionId: version.id, factKey: "REENTRY_ACCEPTANCE", ...wording },
    });
    await retireSupersededEvidence(tx, version, now);
  }
  return wording;
}

// ---- What the pages show -------------------------------------------------------------------------------------------

const sourceLabel = (type) => EVIDENCE_TYPES[type] ?? "Reviewer contact with the program";

// A confirmed fact row or a proposal row, for display. `by` and `at` are who and when for THAT stage: the reviewer who
// confirmed a confirmed value, the editor who proposed a proposal. A row with no stated value is "Not yet confirmed".
export function reentryView(row, stage) {
  if (!row) return { acceptance: "UNKNOWN", label: REENTRY_LABELS.UNKNOWN, conditions: null, support: null, by: null, at: null, stage: "NONE" };
  const proposed = stage === "PROPOSED";
  return {
    acceptance: row.acceptance, label: REENTRY_LABELS[row.acceptance], conditions: row.conditions ?? null,
    support: row.supportSourceType ? { type: sourceLabel(row.supportSourceType), title: row.supportTitle, url: row.supportUrl, date: row.supportDatedAt } : null,
    by: proposed ? row.proposedBy?.displayName ?? null : row.reviewedBy?.displayName ?? null, at: proposed ? row.proposedAt : row.reviewedAt,
    stage: row.acceptance === "UNKNOWN" && !proposed && !row.reviewedBy ? "NONE" : stage,
  };
}

// Why the last confirmed value, as it stands, can't carry a publication (null when it can): nothing in a draft changes
// that except a proposal confirmed by a reviewer.
export function confirmedNote(confirmed) {
  if (confirmed?.acceptance === "ACCEPTS" || confirmed?.acceptance === "ACCEPTS_WITH_CONDITIONS") return null;
  return confirmed?.acceptance === "DOES_NOT_ACCEPT"
    ? "The last confirmed value is that the program does not accept people returning from incarceration, so changes to this listing can't be published as it stands."
    : "Reentry acceptance is Not yet confirmed for this listing, so changes to it can't be published until a supported “accepts” value is proposed, submitted and confirmed by a designated reviewer.";
}

// Everything the editor's draft page shows about the reentry value: the last confirmed value it carries, the current
// proposal and why it can or can't be published, what the public wording would be, and the earlier proposals kept.
export async function reentryPanel(tx, draft, now) {
  const confirmedRow = await tx.listingReentryFact.findUnique({ where: { listingVersionId: draft.baseVersionId ?? draft.id }, select: FACT_SELECT });
  const proposal = await currentProposal(tx, draft.id);
  const fact = await tx.listingFact.findUnique({ where: { listingVersionId_factKey: { listingVersionId: draft.id, factKey: "REENTRY_ACCEPTANCE" } }, select: { state: true, statement: true } });
  const earlier = await tx.listingReentryProposal.findMany({
    where: { listingVersionId: draft.id, withdrawnAt: { not: null } }, orderBy: [{ proposedAt: "desc" }, { id: "desc" }], take: 10, select: PROPOSAL_SELECT,
  });
  return {
    strings: reentryStrings(proposal),
    confirmed: reentryView(confirmedRow, "CONFIRMED"), confirmedNote: confirmedNote(confirmedRow),
    proposal: proposal && { ...reentryView(proposal, "PROPOSED"), block: proposalBlock(proposal, now), supportOk: supportEligibility(proposal, now).ok },
    wording: wordingPreview(fact, confirmedRow, proposal),
    history: earlier.map((row) => ({ ...reentryView(row, "PROPOSED"), withdrawnAt: row.withdrawnAt })),
  };
}
