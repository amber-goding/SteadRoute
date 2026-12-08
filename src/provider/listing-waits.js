// Waiting-period proposals in a listing draft (PRD sections 8, 9, 10 and 23).
//
// An authorized listing editor may propose, for each of four activities (work start, personal outings, visitors, phone use),
// how long after arrival a resident waits: a confirmed number of days (0 means the activity may start immediately), depends
// on conditions, a wait with no set end, or not yet confirmed. The value is typed by choosing it; nothing here reads prose
// to decide a wait, and an unknown never becomes zero. Zero says only that the START is immediate: any other restriction
// stays in the note (for example "Overnight shifts require staff approval"), which the form carries over from the confirmed
// value so a change of days cannot silently drop it.
//
// A proposal is not a fact. It lives in listing_wait_proposals, attributed to the editor who entered it and the time, with no
// reviewer columns, apart from the reviewer-confirmed value in listing_wait_periods that the draft carried forward from its
// base version. Saving a proposal therefore never assigns a reviewer identity, never touches the confirmed value and never
// touches the published version. When a designated reviewer who did not propose it publishes the submission naming it,
// confirmWait writes the confirmed value with that reviewer, the decision time and the proposal's support, and the public
// timing statement that goes with it, in the same transaction as the publication.
//
// Every function takes the caller's transaction and an actor the workspace service already verified as a listing editor for
// the program (or, for confirmWait, the designated reviewer deciding), and reads the state it decides on inside it.
import { MAX_WAIT_DAYS, WAIT_ACTIVITIES, normalizeWait, parseWaitDays } from "../catalog/waits.js";
import { dayCount, waitValue } from "../catalog/format.js";
import { GROUP_LABELS, WAIT_GROUPS, waitGroupOf } from "./listing-draft.js";
import { EVIDENCE_PARTS, EVIDENCE_PROBLEMS, EVIDENCE_TYPES, evidenceFieldName, parseEvidence, supportEligibility } from "./listing-review.js";
import { KEEP, phoenixDay } from "./listing-reentry.js";

export { KEEP };
export const NOTE_LIMIT = 300;
export const WAIT_CHOICES = Object.freeze(["CONFIRMED", "CONDITIONAL", "INDEFINITE", "UNKNOWN"]);
export const WAIT_CHOICE_LABELS = Object.freeze({
  CONFIRMED: "A confirmed number of days (0 means the activity may start immediately)",
  CONDITIONAL: "Depends on conditions",
  INDEFINITE: "A waiting period with no set end",
  UNKNOWN: "Not yet confirmed",
});
const STATED = Object.freeze(["CONFIRMED", "CONDITIONAL", "INDEFINITE"]);
const PUBLIC_SOURCES = new Set(["PUBLIC_WEBPAGE", "PUBLIC_DOCUMENT"]);

// ---- The activities and their form fields -----------------------------------------------------------------------------

// What each activity is called and how its public timing statement reads. The fixed wording below is the only text a
// public statement is made from, apart from the note an editor wrote for that very value.
const WORDING = Object.freeze({
  WORK_START: { immediate: "Work may begin immediately", after: (n) => `Work may begin after ${dayCount(n)}`, conditional: "When work may begin depends on conditions", indefinite: "There is a waiting period before work may begin, with no set end" },
  PERSONAL_OUTINGS: { immediate: "Personal outings are allowed immediately", after: (n) => `Personal outings are allowed after ${dayCount(n)}`, conditional: "When personal outings are allowed depends on conditions", indefinite: "There is a waiting period before personal outings are allowed, with no set end" },
  VISITORS: { immediate: "Visits are allowed immediately", after: (n) => `Visits are allowed after ${dayCount(n)}`, conditional: "When visits are allowed depends on conditions", indefinite: "There is a waiting period before visits are allowed, with no set end" },
  PHONE_USE: { immediate: "Phone use is allowed immediately", after: (n) => `Phone use is allowed after ${dayCount(n)}`, conditional: "When phone use is allowed depends on conditions", indefinite: "There is a waiting period before phone use is allowed, with no set end" },
});

// Every activity a draft can propose: its group, label, public statement topic and the form it is entered in.
export const WAIT_DEFS = Object.freeze(WAIT_GROUPS.map((g) => {
  const base = WAIT_ACTIVITIES.find((a) => a.activity === g.activity);
  return Object.freeze({ ...g, shortLabel: base.label, noun: base.noun });
}));
export const waitDefOf = (activity) => WAIT_DEFS.find((d) => d.activity === activity) ?? null;
export const waitDefOfGroup = (group) => WAIT_DEFS.find((d) => d.group === group) ?? null;

export const choiceName = (group) => `${group}_choice`;
export const daysName = (group) => `${group}_days`;
export const noteName = (group) => `${group}_note`;
export const supportName = (group, part) => evidenceFieldName(group, part);
export const waitFormNames = (group) => [choiceName(group), daysName(group), noteName(group), ...EVIDENCE_PARTS.map((part) => supportName(group, part))];
// The form's error names in page order, for the error summary.
export const WAIT_ERROR_ORDER = Object.freeze(WAIT_DEFS.flatMap((d) => waitFormNames(d.group)));

const visible = (text) => typeof text === "string" && text.trim().length > 0;
const oneLine = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "");
// Control characters (a line break included) and the bidirectional overrides that can disguise text, by code point.
const UNSAFE_RANGES = [[0x00, 0x1f], [0x7f, 0x7f], [0x202a, 0x202e], [0x2066, 0x2069]];
const unsafe = (text) => Array.from(text).some((ch) => UNSAFE_RANGES.some(([low, high]) => ch.codePointAt(0) >= low && ch.codePointAt(0) <= high));
const iso = (date) => (date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString() : null);

export const PROPOSAL_SELECT = {
  id: true, activity: true, state: true, days: true, note: true, supportSourceType: true, supportTitle: true, supportUrl: true, supportDatedAt: true,
  proposedAt: true, revision: true, withdrawnAt: true, proposedById: true, proposedBy: { select: { id: true, displayName: true } },
};
export const WAIT_SELECT = {
  activity: true, state: true, days: true, note: true, reviewedAt: true, supportSourceType: true, supportTitle: true, supportUrl: true, supportDatedAt: true,
  reviewedBy: { select: { displayName: true } },
};

// The current proposals of a version (a draft has at most one per activity: the database allows one current row each).
export const currentWaitProposals = (tx, versionId) => tx.listingWaitProposal.findMany({
  where: { listingVersionId: versionId, withdrawnAt: null }, orderBy: [{ activity: "asc" }, { id: "asc" }], select: PROPOSAL_SELECT,
});

// The proposals a submission was made with: those that were current when it was submitted, even if the editor has since
// replaced or cleared them after a return for changes. Used to show an earlier submission as it was submitted.
export async function waitProposalsAsSubmitted(tx, versionId, submittedAt, defs) {
  const found = [];
  for (const def of defs) {
    const row = await tx.listingWaitProposal.findFirst({
      where: { listingVersionId: versionId, activity: def.activity, proposedAt: { lte: submittedAt }, OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: submittedAt } }] },
      orderBy: [{ proposedAt: "desc" }, { id: "desc" }], select: PROPOSAL_SELECT,
    });
    if (row) found.push(row);
  }
  return found;
}

export const confirmedWaitRows = (tx, versionId) => tx.listingWaitPeriod.findMany({ where: { listingVersionId: versionId }, select: WAIT_SELECT, orderBy: { activity: "asc" } });
export const rowFor = (rows, activity) => rows.find((r) => r.activity === activity) ?? null;

// ---- Strings for the form ---------------------------------------------------------------------------------------------

// The note an editor starts from when proposing a new value. A confirmed wait's note is a limitation that does not change
// the start (for example "Overnight shifts require staff approval"), so it is carried into the form and a change of days
// cannot silently drop it. A conditional or indefinite wait's note explains THAT timing, so it is not carried into a
// different value.
export function carriedNote(confirmedRow) {
  const wait = normalizeWait(confirmedRow);
  return wait.state === "CONFIRMED" && wait.note ? wait.note : "";
}

// The form strings for one activity: the saved proposal's entries, or, with no proposal, "keep the last confirmed value" and
// the note carried from it.
export function waitStrings(def, proposal, confirmedRow) {
  const g = def.group;
  return {
    [choiceName(g)]: proposal ? proposal.state : KEEP,
    [daysName(g)]: proposal && proposal.days !== null && proposal.days !== undefined ? String(proposal.days) : "",
    [noteName(g)]: proposal ? proposal.note ?? "" : carriedNote(confirmedRow),
    [supportName(g, "type")]: proposal?.supportSourceType ?? "",
    [supportName(g, "title")]: proposal?.supportTitle ?? "",
    [supportName(g, "url")]: proposal?.supportUrl ?? "",
    [supportName(g, "date")]: proposal?.supportDatedAt ? phoenixDay(proposal.supportDatedAt) : "",
  };
}

// All four activities' form strings.
export function allWaitStrings(proposals, confirmedRows) {
  return Object.assign({}, ...WAIT_DEFS.map((def) => waitStrings(def, proposals.find((p) => p.activity === def.activity) ?? null, rowFor(confirmedRows, def.activity))));
}

// What was typed in the sections of the waiting-period form that were posted, as safe strings for redisplay (never trusted,
// never interpreted). A group with no choice field was not posted, so it echoes nothing and its saved proposal shows.
export function echoWaits(body) {
  const out = {};
  for (const def of WAIT_DEFS) {
    if (typeof body?.[choiceName(def.group)] !== "string") continue;
    for (const name of waitFormNames(def.group)) {
      const value = body?.[name];
      out[name] = typeof value === "string" ? value.slice(0, name === noteName(def.group) ? NOTE_LIMIT + 140 : 540) : "";
    }
  }
  return out;
}

// Whether the typed section for one activity differs from the saved draft's, for the stale-save comparison. A form with no
// such section leaves the proposal alone, so it has nothing to compare.
export const waitDiffers = (def, saved, typed) => typed?.[choiceName(def.group)] !== undefined
  && waitFormNames(def.group).some((name) => (saved?.[name] ?? "") !== (typed?.[name] ?? ""));

// One activity's section as lines for the stale-save comparison: what the editor typed, or what is saved.
export function describeWaitStrings(def, strings) {
  const g = def.group;
  const choice = strings?.[choiceName(g)];
  if (!choice || choice === KEEP) return ["No proposal. The last confirmed value stays."];
  const lines = [WAIT_CHOICE_LABELS[choice] ?? "Not a listed value"];
  if (strings[daysName(g)] !== "" && strings[daysName(g)] !== undefined) lines.push(`Days: ${strings[daysName(g)]}`);
  if (strings[noteName(g)]) lines.push(`Note: ${strings[noteName(g)]}`);
  const support = [EVIDENCE_TYPES[strings[supportName(g, "type")]], strings[supportName(g, "title")], strings[supportName(g, "url")], strings[supportName(g, "date")] && `dated ${strings[supportName(g, "date")]}`].filter(Boolean).join(" | ");
  if (support) lines.push(`Support: ${support}`);
  return lines;
}

// ---- Reading the form -------------------------------------------------------------------------------------------------

const DAYS_MESSAGE = `Enter whole days using digits only, from 0 to ${MAX_WAIT_DAYS.toLocaleString("en-US")}. Type 0 if the activity may start immediately.`;

// Parses one activity's section of the draft form. A form with no choice field for the activity leaves its proposal alone:
// only an explicit choice proposes, clears or changes it. A section identical to the saved proposal (or, with none, to the
// "keep the confirmed value" state) is unchanged and is not validated again, so a proposal whose support has since aged out
// does not stop an editor saving other changes (the submit step and the reviewer's decision judge the support again).
// Returns
//   { present: false }                                    no section for this activity in the form
//   { present: true, unchanged: true }                    the section equals the saved state
//   { present: true, errors, proposal }                   errors keyed by form field name; proposal is null to keep the
//                                                         confirmed value (clearing any proposal) or the new value
export function parseWait(def, body, now, current, confirmedRow) {
  const g = def.group;
  const choiceRaw = body?.[choiceName(g)];
  if (choiceRaw === undefined) return { present: false };
  const names = waitFormNames(g);
  const errors = {};
  const typed = {};
  for (const name of names) {
    const value = body?.[name];
    if (value === undefined) typed[name] = "";
    else if (typeof value !== "string") { typed[name] = ""; errors[name] = "Enter a single value."; }
    else typed[name] = oneLine(value);
  }
  const saved = waitStrings(def, current, confirmedRow);
  if (!Object.keys(errors).length && names.every((name) => typed[name] === saved[name])) return { present: true, unchanged: true };

  const choice = typed[choiceName(g)];
  const daysText = typed[daysName(g)];
  const note = typed[noteName(g)];
  const supportNames = EVIDENCE_PARTS.map((part) => supportName(g, part));
  if (!errors[choiceName(g)] && choice !== KEEP && !WAIT_CHOICES.includes(choice)) errors[choiceName(g)] = "Choose one of the listed values, or keep the last confirmed value.";
  // A value that carries nothing (keeping the confirmed value, or Not yet confirmed) has no days, note or support. When a
  // saved proposal is cleared or replaced, the fields still hold that proposal's own entries (or the confirmed note), and
  // those are set aside with it. Anything newly typed there is refused, not silently dropped.
  const stray = [daysName(g), noteName(g), ...supportNames].some((name) => typed[name] !== "" && typed[name] !== saved[name]);

  if (!errors[choiceName(g)] && choice === KEEP) {
    if (stray) errors[choiceName(g)] = "You chose to keep the last confirmed value, so there is no proposal to support. Put the days, note and support below back as they were, or choose a value to propose.";
    else if (!current && !Object.keys(errors).length) return { present: true, unchanged: true };
  }
  if (!errors[choiceName(g)] && choice === "UNKNOWN") {
    if (normalizeWait(confirmedRow).state === "UNKNOWN") errors[choiceName(g)] = "This is already Not yet confirmed, so there is nothing to change. Keep the last confirmed value, or choose a value to propose.";
    else if (stray) errors[choiceName(g)] = "A value that is not yet confirmed has no days, note or support. Clear them below, or choose another value.";
  }
  if (!errors[choiceName(g)] && STATED.includes(choice)) {
    if (choice === "CONFIRMED") {
      const parsed = parseWaitDays(daysText);
      if (!errors[daysName(g)] && (parsed.problem || parsed.days === null)) {
        errors[daysName(g)] = parsed.problem ? DAYS_MESSAGE : `Enter the number of days. A blank is not zero: type 0 only if the activity may start immediately.`;
      }
    } else if (!errors[daysName(g)] && daysText !== "") {
      errors[daysName(g)] = "A number of days applies only to a confirmed number of days. Clear it, or choose that value.";
    }
    if (!errors[noteName(g)]) {
      if (Array.from(note).length > NOTE_LIMIT) errors[noteName(g)] = `Use ${NOTE_LIMIT} characters or fewer.`;
      else if (unsafe(note)) errors[noteName(g)] = "Enter the note on one line, without control characters.";
      else if (choice === "CONDITIONAL" && !note) errors[noteName(g)] = "Explain the conditions. The note is shown to participants as written once this is published.";
      else if (choice === "INDEFINITE" && !note) errors[noteName(g)] = "Explain the waiting period that has no set end. The note is shown to participants as written once this is published.";
    }
    // Support is mandatory for every stated value: the same entry rules as the evidence for any changed field.
    const parsed = parseEvidence(body, [g], now);
    for (const [name, message] of Object.entries(parsed.errors)) if (!errors[name]) errors[name] = message;
    if (!Object.keys(errors).length) {
      const entry = parsed.entries[g];
      return {
        present: true,
        errors,
        proposal: {
          state: choice, days: choice === "CONFIRMED" ? parseWaitDays(daysText).days : null, note: note || null,
          supportSourceType: entry.sourceType, supportTitle: entry.sourceTitle, supportUrl: entry.sourceUrl, supportDatedAt: entry.at,
        },
      };
    }
    return { present: true, errors, proposal: null };
  }
  if (Object.keys(errors).length) return { present: true, errors, proposal: null };
  if (choice === "UNKNOWN") return { present: true, errors, proposal: { state: "UNKNOWN", days: null, note: null, supportSourceType: null, supportTitle: null, supportUrl: null, supportDatedAt: null } };
  return { present: true, errors, proposal: null };
}

// Parses all four sections. `edited` lists the activities whose section proposes, replaces or clears something.
export function parseWaits(body, now, currentProposals, confirmedRows) {
  const parsed = {};
  const errors = {};
  const edited = [];
  for (const def of WAIT_DEFS) {
    const current = currentProposals.find((p) => p.activity === def.activity) ?? null;
    const result = parseWait(def, body, now, current, rowFor(confirmedRows, def.activity));
    parsed[def.activity] = { ...result, current };
    Object.assign(errors, result.errors ?? {});
    if (result.present && !result.unchanged) edited.push(def);
  }
  return { parsed, errors, edited };
}

// Writes the editor's changes to the waiting-period proposals in the saving transaction: each edited activity's current
// proposal (if any) is withdrawn and kept, and a new current one is written with the actual editor and time, or none when
// the editor chose to keep the confirmed value.
export async function saveWaitProposals(tx, actor, draft, parsed, edited, now, revision) {
  for (const def of edited) {
    const { current, proposal } = parsed[def.activity];
    if (current) await tx.listingWaitProposal.update({ where: { id: current.id }, data: { withdrawnAt: now } });
    if (proposal) {
      await tx.listingWaitProposal.create({ data: { listingVersionId: draft.id, activity: def.activity, ...proposal, proposedById: actor.id, proposedAt: now, revision } });
    }
  }
}

// ---- Rules ------------------------------------------------------------------------------------------------------------

// Why a proposal can't be submitted or published, in words an editor or a reviewer can act on; null when it can. Every
// state is publishable, but a stated value needs support that still qualifies as of now (the same entry rules as any
// evidence: an editor-given source type, a description, a public address where required, a date within 60 days). Re-judged
// at submission and at publication, so support can age out.
export function waitBlock(proposal, now) {
  const def = waitDefOf(proposal.activity);
  const label = def ? GROUP_LABELS[def.group] : "Waiting period";
  if (proposal.state === "UNKNOWN") return null;
  if (proposal.state === "CONFIRMED" && !(Number.isSafeInteger(proposal.days) && proposal.days >= 0 && proposal.days <= MAX_WAIT_DAYS)) {
    return `The proposal for ${label.toLowerCase()} states no valid number of days, so it isn't confirmed.`;
  }
  if ((proposal.state === "CONDITIONAL" || proposal.state === "INDEFINITE") && !visible(proposal.note)) {
    return `The proposal for ${label.toLowerCase()} gives no explanation, so it isn't confirmed.`;
  }
  const support = supportEligibility(proposal, now);
  if (!support.ok) {
    return `The support recorded for the proposal for ${label.toLowerCase()} no longer qualifies: ${EVIDENCE_PROBLEMS[support.problem]}. Record current support in the draft and save it before submitting or publishing.`;
  }
  return null;
}

// Whether publishing the proposal changes what the typed value MEANS (state, days or note) compared with the confirmed
// value it replaces. Only then is the public statement rewritten and the superseded evidence retired; a new support source
// alone leaves the earlier reviewed wording and its evidence exactly as they were. A confirmed row nobody can use as typed
// (incomplete or malformed) counts as Not yet confirmed, as everywhere else.
export function waitMeaningChanged(confirmedRow, proposal) {
  const confirmed = normalizeWait(confirmedRow);
  return confirmed.state !== proposal.state || confirmed.days !== (proposal.days ?? null) || (confirmed.note ?? null) !== (proposal.note ?? null);
}

// Whether the proposal REMOVES a note the confirmed value carries, so the page can say so plainly: a restriction that is
// not in the note is not in the public statement either.
export function removesNote(confirmedRow, proposal) {
  const confirmed = normalizeWait(confirmedRow);
  return Boolean(confirmed.note) && (proposal.note ?? null) !== confirmed.note;
}

// ---- Public wording ---------------------------------------------------------------------------------------------------

// The public timing statement that goes with a typed value, from fixed wording and the stated note, never from anything an
// editor typed freely beyond the note itself. A confirmed wait with a note keeps the limitation after the timing ("Work may
// begin immediately. Overnight shifts require staff approval."), and any statement with a note is shown as depending on it.
// Not yet confirmed has no statement at all.
export function publicWaitWording(def, { state, days, note }) {
  const words = WORDING[def.activity];
  if (state === "UNKNOWN") return { state: "UNKNOWN", statement: null };
  if (state === "CONFIRMED") {
    const timing = days === 0 ? words.immediate : words.after(days);
    return note ? { state: "CONDITIONAL", statement: `${timing}. ${note}` } : { state: "CONFIRMED", statement: timing };
  }
  if (state === "CONDITIONAL") return { state: "CONDITIONAL", statement: `${words.conditional}: ${note}` };
  return { state: "CONDITIONAL", statement: `${words.indefinite}: ${note}` };
}

// The statement the draft's version shows participants for this activity today, and what it would show if the proposal were
// published (the same statement when the meaning does not change).
export function wordingPreview(def, fact, confirmedRow, proposal) {
  const now = fact && (fact.state === "CONFIRMED" || fact.state === "CONDITIONAL") && fact.statement?.trim() ? fact.statement.trim() : null;
  if (!proposal) return { current: now, afterPublication: now, changes: false };
  const changes = waitMeaningChanged(confirmedRow, proposal);
  const wording = publicWaitWording(def, proposal);
  return { current: now, afterPublication: changes ? wording.statement : now, changes };
}

// ---- Evidence ---------------------------------------------------------------------------------------------------------

// Source evidence for one activity's value. Evidence for the public statement is keyed by its fact topic, evidence for a
// typed activity by the activity, and evidence for an editable group by the group's name; all are this one value.
export const waitEvidenceKeys = (def) => [...new Set([def.factKey, def.activity, def.group])];
export const evidenceDefOf = (row) => WAIT_DEFS.find((d) => waitEvidenceKeys(d).includes(row.fieldKey)) ?? null;

// Withdraws, from the version being published, the copied source evidence that supported the value it replaces: it
// describes the previous meaning and must not certify the new one on the public profile or in later drafts. The rows are the
// new version's own copies, so the superseded version keeps its evidence untouched, and the rows themselves are kept for
// history (withdrawn, never deleted). Evidence recorded for an editor's own proposal is not here: a proposal's support stays
// with the proposal and is never public.
export const retireSupersededWaitEvidence = (tx, version, def, now) => tx.sourceEvidence.updateMany({
  where: { listingVersionId: version.id, valueDigest: null, withdrawnAt: null, fieldKey: { in: waitEvidenceKeys(def) } }, data: { withdrawnAt: now },
});

// Confirms the proposal as the version's wait for its activity, with the deciding reviewer, the decision time and the
// proposal's support; rewrites the public timing statement when the meaning changes; and then withdraws the copied evidence
// for the previous meaning. When only the support changes, the meaning (and so the statement and its evidence) is unchanged
// and nothing is withdrawn. Runs inside the publishing transaction, after every check has passed.
export async function confirmWait(tx, version, def, proposal, confirmedRow, reviewer, now) {
  const data = {
    state: proposal.state, days: proposal.days ?? null, note: proposal.note ?? null, supportSourceType: proposal.supportSourceType, supportTitle: proposal.supportTitle,
    supportUrl: proposal.supportUrl, supportDatedAt: proposal.supportDatedAt, reviewedById: reviewer.id, reviewedAt: now,
  };
  await tx.listingWaitPeriod.upsert({
    where: { listingVersionId_activity: { listingVersionId: version.id, activity: def.activity } },
    update: data, create: { listingVersionId: version.id, activity: def.activity, ...data },
  });
  const wording = publicWaitWording(def, proposal);
  const changed = waitMeaningChanged(confirmedRow, proposal);
  if (changed) {
    await tx.listingFact.upsert({
      where: { listingVersionId_factKey: { listingVersionId: version.id, factKey: def.factKey } },
      update: wording, create: { listingVersionId: version.id, factKey: def.factKey, ...wording },
    });
    await retireSupersededWaitEvidence(tx, version, def, now);
  }
  return { activity: def.activity, label: def.shortLabel, statement: wording.statement, changed };
}

// ---- What the pages show ----------------------------------------------------------------------------------------------

const sourceLabel = (type) => EVIDENCE_TYPES[type] ?? "Reviewer contact with the program";

// A support record in the shape of an evidence record: recorded by the proposer, with a source address only for a public
// source. It is judged by the same rules as any evidence (supportEligibility) wherever it is relied on.
export const waitSupport = (p) => p.supportSourceType && {
  id: p.id, sourceType: p.supportSourceType, title: p.supportTitle, url: PUBLIC_SOURCES.has(p.supportSourceType) ? p.supportUrl : null,
  date: p.supportDatedAt, recordedBy: p.proposedBy?.displayName ?? null,
};

// A confirmed wait row or a proposal row, for display. `by` and `at` are who and when for THAT stage: the reviewer who
// confirmed a confirmed value, the editor who proposed a proposal. A value with no individual reviewer (seeded or confirmed
// with its whole version) says so rather than naming one.
export function waitView(def, row, stage) {
  const proposed = stage === "PROPOSED";
  const wait = normalizeWait(row);
  const shown = waitValue(def.activity, wait);
  return {
    activity: def.activity, state: wait.state, days: wait.days, text: shown.text, note: shown.detail ?? null,
    support: row?.supportSourceType ? { type: sourceLabel(row.supportSourceType), title: row.supportTitle, url: row.supportUrl, date: row.supportDatedAt } : null,
    by: row ? (proposed ? row.proposedBy?.displayName ?? null : row.reviewedBy?.displayName ?? null) : null,
    at: row ? (proposed ? row.proposedAt : row.reviewedAt ?? null) : null,
    stage: !row ? "NONE" : proposed ? "PROPOSED" : row.reviewedBy ? "CONFIRMED" : "UNATTRIBUTED",
  };
}

// The proposal as the pages and the stored check show it: who proposed it and when, and no reviewer.
export function waitObserved(proposal) {
  return {
    stage: "PROPOSED", proposalId: proposal.id ?? null, activity: proposal.activity, state: proposal.state, days: proposal.days ?? null, note: visible(proposal.note) ? proposal.note : null,
    proposedBy: proposal.proposedBy?.displayName ?? null, proposedAt: iso(proposal.proposedAt), reviewedBy: null, reviewedAt: null,
    support: proposal.supportSourceType
      ? { type: proposal.supportSourceType, title: proposal.supportTitle ?? null, url: proposal.supportUrl ?? null, datedAt: iso(proposal.supportDatedAt) }
      : null,
  };
}

// Everything the editor's draft page shows about the four waiting periods: for each activity the last confirmed value the
// draft carries, the current proposal and why it can or can't be submitted, what the public statement would be, and the
// earlier proposals kept.
export async function waitPanel(tx, draft, now) {
  const confirmedRows = await confirmedWaitRows(tx, draft.baseVersionId ?? draft.id);
  const proposals = await currentWaitProposals(tx, draft.id);
  const facts = await tx.listingFact.findMany({ where: { listingVersionId: draft.id, factKey: { in: WAIT_DEFS.map((d) => d.factKey) } }, select: { factKey: true, state: true, statement: true } });
  const earlier = await tx.listingWaitProposal.findMany({
    where: { listingVersionId: draft.id, withdrawnAt: { not: null } }, orderBy: [{ proposedAt: "desc" }, { id: "desc" }], take: 40, select: PROPOSAL_SELECT,
  });
  const ownRows = await confirmedWaitRows(tx, draft.id);
  return {
    strings: allWaitStrings(proposals, ownRows),
    waits: WAIT_DEFS.map((def) => {
      const confirmedRow = rowFor(confirmedRows, def.activity);
      const proposal = proposals.find((p) => p.activity === def.activity) ?? null;
      const fact = facts.find((f) => f.factKey === def.factKey) ?? null;
      return {
        activity: def.activity, group: def.group, label: GROUP_LABELS[def.group], shortLabel: def.shortLabel, factKey: def.factKey,
        confirmed: waitView(def, confirmedRow, "CONFIRMED"),
        proposal: proposal && {
          ...waitView(def, proposal, "PROPOSED"), block: waitBlock(proposal, now), removesNote: removesNote(confirmedRow, proposal), meaningChanged: waitMeaningChanged(confirmedRow, proposal),
          supportOk: proposal.state === "UNKNOWN" || supportEligibility(proposal, now).ok,
        },
        wording: wordingPreview(def, fact, confirmedRow, proposal),
        history: earlier.filter((row) => row.activity === def.activity).map((row) => ({ ...waitView(def, row, "PROPOSED"), withdrawnAt: row.withdrawnAt })),
      };
    }),
  };
}
