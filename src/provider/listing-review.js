// Publication review rules (PRD sections 8 and 9), as pure functions: evidence entries, the digest that binds
// evidence to one proposed value, the publication minimums, and which valid confirmation (if any) starts the
// freshness clock of a published version. The transactional service (listing-submissions.js) reads state and
// applies these; nothing here touches the database.
import { createHash } from "node:crypto";
import { FRESHNESS_DAYS, confirmationDate, isFresh } from "../catalog/freshness.js";
import { DRAFT_FIELDS, FIELD_KEYS, parseWebsite } from "./listing-draft.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// ---- Checks ------------------------------------------------------------------------------------------------

// The PRD's publication minimums: identity, Arizona location, category, reentry acceptance and a legitimate
// contact or source. Each must be confirmed in the listing's structured data AND explicitly recorded by the
// reviewer for this decision; neither an earlier publication nor free text stands in for either.
export const MINIMUM_CHECKS = Object.freeze({
  IDENTITY: "Program and organization identity",
  ARIZONA_LOCATION: "Arizona location",
  CATEGORY: "Program category",
  REENTRY_ACCEPTANCE: "Reentry acceptance",
  CONTACT_OR_SOURCE: "Legitimate contact or source details",
});
export const CHANGES_CHECK = "CHANGES_AND_EVIDENCE";
export const WHOLE_CHECK = "WHOLE_LISTING_REVIEW";
// Every check a publication needs (the database requires exactly these six), in page order.
export const REQUIRED_CHECKS = Object.freeze([...Object.keys(MINIMUM_CHECKS), CHANGES_CHECK]);
export const CHECK_LABELS = Object.freeze({
  ...MINIMUM_CHECKS,
  [CHANGES_CHECK]: "Changed information, evidence and unresolved concerns",
  [WHOLE_CHECK]: "Whole-listing review",
});

const visible = (text) => typeof text === "string" && text.trim().length > 0;

// Reentry acceptance is an explicit typed value recorded by a reviewer with its support (listing_reentry_facts),
// never read from a statement's wording. Only a positive value permits publication.
export const REENTRY_LABELS = Object.freeze({
  UNKNOWN: "Not yet confirmed",
  ACCEPTS: "Accepts people returning from incarceration",
  ACCEPTS_WITH_CONDITIONS: "Accepts people returning from incarceration, depending on conditions",
  DOES_NOT_ACCEPT: "Does not accept people returning from incarceration",
});
export const POSITIVE_ACCEPTANCE = Object.freeze(["ACCEPTS", "ACCEPTS_WITH_CONDITIONS"]);
const iso = (date) => (date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString() : null);

// The typed value with its attribution and support, as the page and the stored check show it.
export function reentryObserved(reentry) {
  return {
    acceptance: reentry?.acceptance ?? "UNKNOWN",
    conditions: visible(reentry?.conditions) ? reentry.conditions : null,
    reviewedBy: reentry?.reviewedBy?.displayName ?? null,
    reviewedAt: iso(reentry?.reviewedAt),
    support: reentry?.supportSourceType
      ? { type: reentry.supportSourceType, title: reentry.supportTitle ?? null, url: reentry.supportUrl ?? null, datedAt: iso(reentry.supportDatedAt) }
      : null,
  };
}

// ---- Reentry acceptance proposals ------------------------------------------------------------------------------
//
// An authorized editor may PROPOSE a draft's reentry acceptance (listing_reentry_proposals): a typed value, its
// conditions and what supports it, attributed to the editor who entered it and never to a reviewer. A proposal is not a
// fact. It becomes the version's confirmed fact (listing_reentry_facts, with the reviewer and the decision time) only
// when a designated reviewer who did not propose it publishes the submission that names it. Nothing here reads prose.

// Conditions are public wording once published (see publicReentryWording), so they stop short of the statement's 500.
export const CONDITIONS_LIMIT = 400;

// The support a proposal gives, judged by the same entry rules as the evidence for any changed field: an editor-given
// source type, an attributable description, a public address where required, and a date that is not in the future
// and falls inside the 60-day window. Re-judged at submission and at publication, so support can age out.
export function supportEligibility(proposal, now) {
  const confirmation = proposal.supportSourceType === "PROVIDER_CONFIRMATION";
  return evidenceEligibility({
    sourceType: proposal.supportSourceType, recordedBy: proposal.proposedBy ?? null, sourceTitle: proposal.supportTitle, sourceUrl: proposal.supportUrl,
    confirmedAt: confirmation ? proposal.supportDatedAt : null, retrievedAt: confirmation ? null : proposal.supportDatedAt,
  }, now);
}

// Why a proposal can't be submitted or published, in words an editor or a reviewer can act on; null when it can. Only a
// supported value that accepts people returning from incarceration satisfies the publication minimum. Negative and
// unknown values stay saveable but never reach a reviewer as something to publish.
export function proposalBlock(proposal, now) {
  if (proposal.acceptance === "UNKNOWN") {
    return "This proposal records reentry acceptance as Not yet confirmed. It can be saved, but it can't be submitted or published: only a supported value that accepts people returning from incarceration can be published.";
  }
  if (proposal.acceptance === "DOES_NOT_ACCEPT") {
    return "This proposal records that the program does not accept people returning from incarceration. It can be saved, but it can't be submitted or published here: only a supported value that accepts them can be published, and a reviewer-confirmed loss of eligibility has no route in this build yet.";
  }
  if (proposal.acceptance === "ACCEPTS_WITH_CONDITIONS" && !visible(proposal.conditions)) {
    return "This proposal accepts people returning from incarceration depending on conditions, but states none, so it isn't confirmed.";
  }
  const support = supportEligibility(proposal, now);
  if (!support.ok) {
    return `The support recorded for this proposal no longer qualifies: ${EVIDENCE_PROBLEMS[support.problem]}. Record current support in the draft and save it before submitting or publishing.`;
  }
  return null;
}

// The proposed value as the page and the stored check show it: who proposed it and when, and no reviewer.
export function proposalObserved(proposal) {
  return {
    stage: "PROPOSED",
    proposalId: proposal.id ?? null,
    acceptance: proposal.acceptance,
    conditions: visible(proposal.conditions) ? proposal.conditions : null,
    proposedBy: proposal.proposedBy?.displayName ?? null,
    proposedAt: iso(proposal.proposedAt),
    reviewedBy: null,
    reviewedAt: null,
    support: proposal.supportSourceType
      ? { type: proposal.supportSourceType, title: proposal.supportTitle ?? null, url: proposal.supportUrl ?? null, datedAt: iso(proposal.supportDatedAt) }
      : null,
  };
}

// Evaluates the structured prerequisites of the publication minimums from rows read in the deciding transaction.
// `met` says only that the data supports the check; the reviewer's own explicit confirmation is separate. When the
// draft carries a reentry acceptance proposal, the proposal is what this publication would confirm, so it is judged
// (with its support, as of `now`) in place of the carried-forward confirmed value.
// `proposalSources` counts the editors' proposals in the draft (reentry acceptance, waiting periods) whose recorded support
// still qualifies as of `now` (proposalSourceCount). Such support is a source like any evidence record, so it satisfies the
// "legitimate contact or source" minimum on its own (PRD section 8: contact OR source).
export function evaluateMinimums({ program, organization, location, reentry, reentryProposal = null, version, evidenceCount, proposalSources = 0, now = new Date() }) {
  const phone = visible(version.publicPhone);
  const website = visible(version.publicWebsite);
  const observedReentry = reentryObserved(reentry);
  const stated = POSITIVE_ACCEPTANCE.includes(observedReentry.acceptance);
  const proposalReason = reentryProposal ? proposalBlock(reentryProposal, now) : null;
  // A stated value counts only with its reviewer and support, and conditions where acceptance depends on them.
  const attributable = Boolean(observedReentry.reviewedBy && observedReentry.reviewedAt && observedReentry.support?.type && visible(observedReentry.support.title) && observedReentry.support.datedAt);
  const conditionsOk = observedReentry.acceptance !== "ACCEPTS_WITH_CONDITIONS" || visible(observedReentry.conditions);
  const reentryReason = observedReentry.acceptance === "DOES_NOT_ACCEPT"
    ? "Reentry acceptance is recorded as not accepted. A listing that does not accept people returning from incarceration can't be published here."
    : stated
      ? "Reentry acceptance is recorded without a reviewer, a support source or its conditions, so it isn't confirmed."
      : "Reentry acceptance is not yet confirmed in this listing. It stays Not yet confirmed and must be recorded as accepted, with its support, before publication.";
  return {
    IDENTITY: {
      met: visible(program.name) && visible(organization.legalName) && organization.status === "ACTIVE",
      reason: "The program name, the organization's legal name and an active organization are not all recorded.",
      observed: { program: program.name, organization: organization.legalName, organizationStatus: organization.status },
    },
    ARIZONA_LOCATION: {
      met: location.state === "AZ" && visible(location.city),
      reason: "The listing's location is not recorded as a city in Arizona.",
      observed: { city: location.city, state: location.state },
    },
    CATEGORY: {
      met: program.category === "TRANSITIONAL_HOUSING" || program.category === "SOBER_LIVING",
      reason: "The program category is not recorded as transitional housing or sober living.",
      observed: { category: program.category },
    },
    REENTRY_ACCEPTANCE: reentryProposal
      // A proposal is judged as a proposal: its own value, conditions and support, attributed to its proposer. The
      // reviewer's confirmation of this check is what confirms exactly this value.
      ? { met: proposalReason === null, reason: proposalReason ?? "", observed: proposalObserved(reentryProposal) }
      : {
        // The typed value decides: confirmed positive acceptance with its support. Negative, unknown or unsupported
        // blocks. No statement's wording is read, and no CONFIRMED statement is converted into acceptance.
        met: stated && attributable && conditionsOk,
        reason: reentryReason,
        observed: observedReentry,
      },
    CONTACT_OR_SOURCE: {
      met: phone || website || evidenceCount > 0 || proposalSources > 0,
      reason: "The listing has no public phone, no public website and no source evidence, and no proposal in it has current support.",
      observed: { publicPhone: phone, publicWebsite: website, evidenceRecords: evidenceCount, proposalSources },
    },
  };
}

// How many of a draft's proposals (a reentry acceptance proposal and waiting-period proposals) carry support that still
// qualifies as of `now`, under the same entry rules as any evidence record. A Not yet confirmed proposal has no support.
export function proposalSourceCount(proposals, now) {
  return proposals.filter((p) => p && p.supportSourceType && supportEligibility(p, now).ok).length;
}

// ---- Evidence bound to a proposed value ----------------------------------------------------------------------

// A digest of one field group's proposed value. Evidence recorded for that value carries it, so it certifies that
// exact value and no other (a later edit, or a copy from the base version, does not match).
export function valueDigest(key, value) {
  return createHash("sha256").update(JSON.stringify([key, value ?? null])).digest("hex");
}

export const EVIDENCE_TYPES = Object.freeze({
  PROVIDER_CONFIRMATION: "Provider confirmation",
  PUBLIC_WEBPAGE: "Public web page",
  PUBLIC_DOCUMENT: "Public document",
});
export const EVIDENCE_LIMITS = Object.freeze({ title: 300, url: 500, windowDays: FRESHNESS_DAYS });
const UNSAFE = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;

export const evidenceFieldName = (key, part) => `evidence_${key}_${part}`;
export const EVIDENCE_PARTS = Object.freeze(["type", "title", "url", "date"]);

// The calendar date typed as YYYY-MM-DD, as the start of that day in Arizona (UTC-7, no daylight saving time).
export function dayStart(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const date = new Date(`${text}T00:00:00-07:00`);
  if (Number.isNaN(date.getTime())) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d ? date : null;
}

// A source date is current when it is not in the future and falls inside the freshness window.
export const isEvidenceCurrent = (at, now) => at instanceof Date && !Number.isNaN(at.getTime()) && at <= now && at > new Date(now.getTime() - EVIDENCE_LIMITS.windowDays * DAY_MS);

export const EVIDENCE_PROBLEMS = Object.freeze({
  untyped: "its source type is not one an editor can give",
  unattributed: "nobody is recorded as having entered it",
  untitled: "it has no description",
  unaddressed: "its public web address is missing or not a public address",
  undated: "it has no date",
  future: "its date is in the future",
  expired: `its date is more than ${EVIDENCE_LIMITS.windowDays} days old`,
});

// Whether an evidence record recorded for a proposed value may still support it NOW. A matching value digest only
// says which value the record was written for; the same entry rules that applied when it was typed apply again at
// resubmission and at publication, so support does not outlive its date. Returns { ok } or { ok: false, problem }.
export function evidenceEligibility(row, now) {
  if (!Object.hasOwn(EVIDENCE_TYPES, row.sourceType)) return { ok: false, problem: "untyped" };
  if (!row.recordedBy) return { ok: false, problem: "unattributed" };
  if (!visible(row.sourceTitle)) return { ok: false, problem: "untitled" };
  if (row.sourceType === "PUBLIC_WEBPAGE" && !(visible(row.sourceUrl) && parseWebsite(row.sourceUrl))) return { ok: false, problem: "unaddressed" };
  const at = row.confirmedAt ?? row.retrievedAt;
  if (!at) return { ok: false, problem: "undated" };
  if (at > now) return { ok: false, problem: "future" };
  if (!isEvidenceCurrent(at, now)) return { ok: false, problem: "expired" };
  return { ok: true };
}

const oneLine = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : null);

// Evidence entries for the field groups that need them, from the submit form. Returns { entries, errors } with
// errors keyed by form field name. An entry is attributable (type, a description, a date) and current: its date
// is not in the future and within the 60-day freshness window, so stale or future-dated support is refused.
export function parseEvidence(body, groups, now) {
  const entries = {};
  const errors = {};
  for (const key of groups) {
    const raw = {};
    for (const part of EVIDENCE_PARTS) {
      const value = body?.[evidenceFieldName(key, part)];
      if (value === undefined) raw[part] = "";
      else if (typeof value !== "string") { raw[part] = ""; errors[evidenceFieldName(key, part)] = "Enter a single value."; }
      else raw[part] = oneLine(value);
    }
    const bad = (part, message) => { if (!errors[evidenceFieldName(key, part)]) errors[evidenceFieldName(key, part)] = message; };
    if (!Object.hasOwn(EVIDENCE_TYPES, raw.type)) bad("type", "Choose what supports this change.");
    if (!raw.title) bad("title", "Describe the source in a few words.");
    else if (Array.from(raw.title).length > EVIDENCE_LIMITS.title) bad("title", `Use ${EVIDENCE_LIMITS.title} characters or fewer.`);
    else if (UNSAFE.test(raw.title)) bad("title", "Enter this on one line, without control characters.");
    if (raw.type === "PUBLIC_WEBPAGE" && !raw.url) bad("url", "Enter the public web address of the page.");
    else if (raw.type === "PROVIDER_CONFIRMATION" && raw.url) bad("url", "A provider confirmation has no web address. Leave this blank.");
    else if (raw.url && (Array.from(raw.url).length > EVIDENCE_LIMITS.url || !parseWebsite(raw.url))) {
      bad("url", "Enter a public web address starting with http:// or https:// that has a domain name, with no spaces, sign-in details or internal address.");
    }
    const at = raw.date ? dayStart(raw.date) : null;
    if (!raw.date) bad("date", "Enter the date as YYYY-MM-DD.");
    else if (!at) bad("date", "Enter a real date as YYYY-MM-DD.");
    else if (at > now) bad("date", "The date can't be in the future.");
    else if (!isEvidenceCurrent(at, now)) bad("date", `The source must be from the last ${EVIDENCE_LIMITS.windowDays} days. Older support is not current.`);
    if (!Object.keys(errors).some((name) => name.startsWith(`evidence_${key}_`))) {
      entries[key] = { sourceType: raw.type, sourceTitle: raw.title, sourceUrl: raw.url || null, at };
    }
  }
  return { entries, errors };
}

// What was typed for the evidence fields, as safe strings for redisplay.
export function echoEvidence(body) {
  const out = {};
  for (const key of FIELD_KEYS) {
    for (const part of EVIDENCE_PARTS) {
      const value = body?.[evidenceFieldName(key, part)];
      out[evidenceFieldName(key, part)] = typeof value === "string" ? value.slice(0, 540) : "";
    }
  }
  return out;
}

// ---- Freshness -----------------------------------------------------------------------------------------------

export const OVERDUE_MESSAGE = "This listing is past its 60-day freshness date, so it is no longer shown to participants. Putting an overdue listing back in search needs a reviewer's explicit reinstatement with checks that are not built yet, so changes to it can't be submitted or published here.";

// Which valid confirmation starts the freshness clock of the version being published. Delays never refresh a
// listing: the clock keeps the base version's last valid confirmation unless a real, still-valid whole-listing
// confirmation is newer, namely
//   - a provider-managed listing's editor confirmed the WHOLE listing when submitting (the date they submitted); or
//   - a research listing's reviewer completed a whole-listing review in this decision (the date of this decision).
// Anything else, including a changed-fields review alone, carries the base version's date forward unchanged.
// An overdue base is refused outright: reinstatement is not built.
export function confirmationPlan({ listingType, base, confirmsWholeListing, submittedAt, reviewerWhole, now }) {
  if (!isFresh(base, now)) return { ok: false, overdue: true };
  let applied = { at: confirmationDate(base), basis: "CARRIED_FORWARD" };
  const notes = [];
  if (listingType === "PROVIDER_MANAGED" && confirmsWholeListing) {
    const candidate = { lastValidConfirmationAt: submittedAt };
    if (!isFresh(candidate, now)) notes.push("The provider's whole-listing confirmation has expired during review and does not refresh the listing.");
    else if (submittedAt > applied.at) applied = { at: submittedAt, basis: "PROVIDER_ATTESTATION" };
  }
  if (listingType === "RESEARCH" && reviewerWhole) applied = { at: now, basis: "REVIEWER_REVIEW" };
  return { ok: true, at: applied.at, basis: applied.basis, notes };
}

// A first listing has no earlier confirmation to carry forward. Its only valid confirmation is the provider's own
// confirmation of the whole listing, made on the exact snapshot when the editor submitted it (required for a first
// listing), so its freshness clock starts at the submission. It is refused once that confirmation is itself past the
// 60-day window: publishing it would put an already-overdue listing in search, and review delay never refreshes it.
export const FIRST_LISTING_EXPIRED = "The provider's whole-listing confirmation for this first listing is more than 60 days old, so it can't start the listing's freshness clock. Return it so an editor can confirm the whole listing again.";
export function firstListingPlan({ confirmsWholeListing, submittedAt, now }) {
  if (!confirmsWholeListing) return { ok: false, missing: true };
  if (!isFresh({ lastValidConfirmationAt: submittedAt }, now)) return { ok: false, overdue: true };
  return { ok: true, at: submittedAt, basis: "PROVIDER_ATTESTATION", notes: [] };
}

export const CONFIRMATION_BASIS_LABELS = Object.freeze({
  PROVIDER_ATTESTATION: "the provider's whole-listing confirmation when it was submitted",
  REVIEWER_REVIEW: "this reviewer's completed whole-listing review",
  CARRIED_FORWARD: "the base version's last valid confirmation, carried forward unchanged",
});

export { DRAFT_FIELDS, FIELD_KEYS };
