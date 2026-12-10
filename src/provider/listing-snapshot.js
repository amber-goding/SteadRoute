// A read-only snapshot of one exact listing version (PRD sections 8 and 9), shown before an editor confirms the
// whole listing or a reviewer completes a whole-listing review. It is built from the version's own rows in the
// caller's transaction, using the same typed records and wording rules participants' profiles use, so what the
// person confirms is what participants would see: the editable and unchanged details, the typed policy and filter
// values with every unknown stated as such, the recorded reentry acceptance with its support, provenance, and the
// source details. Nothing here writes.
//
// Boundaries: only the city and state of the place are read (no street address, postal code or coordinates, and
// the confidential location details are never selected), and a source excerpt is read and shown only when a
// reviewer marked it displayable for the public. The digest binds a confirmation to this exact content.
import { createHash } from "node:crypto";
import { recurringCostSummary, upfrontCostSummary } from "../catalog/costs.js";
import * as fmt from "../catalog/format.js";
import { ACCESS_LABELS, ACCESS_TOPICS } from "../catalog/accessibility.js";
import { AID_LABELS, AID_TOPICS } from "../catalog/aid.js";
import { EMPLOYMENT_LABELS, ENTRY_DEF, SHIFT_DEFS, SUPPORT_DEFS } from "../catalog/employment.js";
import { FAMILY_LABELS, HOUSEHOLD_TOPICS, SUPPORT_TOPICS as FAMILY_SUPPORT_TOPICS } from "../catalog/family.js";
import { FACT_TOPICS, toEvidenceRecord, toProfileRecord } from "../catalog/profile.js";
import { TRANSPORT_LABELS, TRANSPORT_TOPICS } from "../catalog/transportation.js";
import { WAIT_ACTIVITIES } from "../catalog/waits.js";
import { REENTRY_LABELS, proposalBlock, proposalObserved, reentryObserved } from "./listing-review.js";
import { currentProposal, publicReentryWording, wordingPreview } from "./listing-reentry.js";
import { WAIT_DEFS, currentWaitProposals, waitBlock, waitObserved, wordingPreview as waitWordingPreview } from "./listing-waits.js";

const NOT_CONFIRMED = "Not yet confirmed";

export const REENTRY_SELECT = {
  acceptance: true, conditions: true, reviewedAt: true, supportSourceType: true, supportTitle: true, supportUrl: true, supportDatedAt: true,
  reviewedBy: { select: { displayName: true } },
};

const SELECT = {
  id: true, versionNumber: true, status: true, revision: true, listingType: true, intakeStatus: true, baseVersionId: true,
  summary: true, publicPhone: true, publicWebsite: true,
  recurringCostState: true, recurringCostMinCents: true, recurringCostMaxCents: true, recurringBillingPeriod: true, recurringCostBasis: true, recurringCostNote: true,
  upfrontCostState: true, upfrontCostCents: true, upfrontCostNote: true,
  waitPeriods: {
    select: {
      activity: true, state: true, days: true, note: true, reviewedAt: true, supportSourceType: true, supportTitle: true, supportUrl: true, supportDatedAt: true,
      reviewedBy: { select: { displayName: true } },
    },
    orderBy: { activity: "asc" },
  },
  familyFacts: { select: { topic: true, state: true, maxCount: true, minAgeYears: true, maxAgeYears: true, note: true }, orderBy: { topic: "asc" } },
  employmentFacts: { select: { topic: true, state: true, note: true }, orderBy: { topic: "asc" } },
  aidFacts: { select: { topic: true, state: true, documentation: true, note: true }, orderBy: { topic: "asc" } },
  accessibilityFacts: { select: { topic: true, state: true, scope: true, note: true }, orderBy: { topic: "asc" } },
  transportFacts: { select: { topic: true, state: true, chargeState: true, chargeCents: true, chargeBasis: true, destinations: true, note: true }, orderBy: { topic: "asc" } },
  facts: { select: { factKey: true, state: true, statement: true }, orderBy: { factKey: "asc" } },
  reentryFact: { select: REENTRY_SELECT },
  baseVersion: { select: { versionNumber: true, lastValidConfirmationAt: true } },
  programLocation: {
    select: {
      id: true, participationStatus: true,
      program: { select: { name: true, category: true, organization: { select: { publicName: true, legalName: true, isFictional: true } } } },
      location: { select: { city: true, state: true } },
    },
  },
  sourceEvidence: {
    where: { withdrawnAt: null },
    select: {
      id: true, fieldKey: true, sourceType: true, sourceTitle: true, sourceUrl: true, excerptDisplayable: true, retrievedAt: true, confirmedAt: true, reviewedAt: true,
      valueDigest: true, recordedBy: { select: { displayName: true } },
    },
    orderBy: [{ fieldKey: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  },
};

const STATUS = { DRAFT: "Draft", IN_REVIEW: "In review", PUBLISHED: "Published", SUPERSEDED: "Superseded" };
const row = (label, text, { detail = null, unknown = false } = {}) => ({ label, text, detail: detail || null, unknown });
const typed = (label, value, unknownState) => row(label, value.text, { detail: value.detail, unknown: unknownState === "UNKNOWN" });
const sourceKind = { PROVIDER_CONFIRMATION: "Provider confirmation", PUBLIC_WEBPAGE: "Public web page", PUBLIC_DOCUMENT: "Public document", REVIEWER_CONTACT: "Reviewer contact with the program" };

function reentryRows(reentry, proposal, now, fact) {
  const o = reentryObserved(reentry);
  const rows = [row("Reentry acceptance, recorded value", REENTRY_LABELS[o.acceptance], { unknown: o.acceptance === "UNKNOWN" })];
  if (o.conditions) rows.push(row("Conditions", o.conditions));
  if (o.reviewedBy) rows.push(row("Recorded by", `${o.reviewedBy}${o.reviewedAt ? ` on ${fmt.date(new Date(o.reviewedAt))}` : ""}`));
  if (o.support) {
    const parts = [sourceKind[o.support.type] ?? "Source", o.support.title, o.support.url, o.support.datedAt ? `dated ${fmt.date(new Date(o.support.datedAt))}` : null].filter(Boolean);
    rows.push(row("Supported by", parts.join(" · ")));
  } else if (o.acceptance !== "UNKNOWN") rows.push(row("Supported by", "No support recorded", { unknown: true }));
  // An editor's proposal is shown as exactly that: proposed, by whom and when, with no reviewer, and what would be
  // public if a reviewer confirmed it. It is part of the exact version, so a change to it changes the digest.
  if (proposal) {
    const p = proposalObserved(proposal);
    const block = proposalBlock(proposal, now);
    // The recorded value above carries the "not yet confirmed" flag; a proposal is a proposal, not an unknown of the listing.
    rows.push(row("Reentry acceptance, proposed value (not confirmed by a reviewer)", REENTRY_LABELS[p.acceptance]));
    if (p.conditions) rows.push(row("Proposed conditions", p.conditions));
    rows.push(row("Proposed by", `${p.proposedBy ?? "Unknown"}${p.proposedAt ? ` on ${fmt.date(new Date(p.proposedAt))}` : ""}`));
    if (p.support) {
      const parts = [sourceKind[p.support.type] ?? "Source", p.support.title, p.support.url, p.support.datedAt ? `dated ${fmt.date(new Date(p.support.datedAt))}` : null].filter(Boolean);
      rows.push(row("Proposal support", parts.join(" · ")));
    }
    const wording = wordingPreview(fact, reentry, proposal);
    const publishable = Boolean(publicReentryWording(proposal));
    const text = !publishable ? "Nothing can be published from this proposal" : wording.changes ? wording.afterPublication : `${wording.current ?? NOT_CONFIRMED} (unchanged: the proposal does not change what the value means)`;
    rows.push(row("Public wording if confirmed and published", text));
    if (block) rows.push(row("Why this proposal can't be published", block));
  }
  return rows;
}

// One activity's waiting period: the typed value, who confirmed it and what supported it (when an individual reviewer did),
// and, when the draft carries one, the editor's proposal for it, shown as exactly that: proposed, by whom and when, with no
// reviewer, and what would be public if a reviewer confirmed it. A proposal is part of the exact version, so a change to it
// changes the digest.
function waitRows({ activity, label }, stored, wait, proposal, statementFact, now) {
  const rows = [typed(label, fmt.waitValue(activity, wait), wait.state)];
  if (stored?.reviewedBy) rows.push(row(`${label}, confirmed by`, `${stored.reviewedBy.displayName}${stored.reviewedAt ? ` on ${fmt.date(stored.reviewedAt)}` : ""}`));
  if (stored?.supportSourceType) {
    const parts = [sourceKind[stored.supportSourceType] ?? "Source", stored.supportTitle, stored.supportUrl, stored.supportDatedAt ? `dated ${fmt.date(stored.supportDatedAt)}` : null].filter(Boolean);
    rows.push(row(`${label}, supported by`, parts.join(" · ")));
  }
  if (proposal) {
    const def = WAIT_DEFS.find((d) => d.activity === activity);
    const p = waitObserved(proposal);
    const shown = fmt.waitValue(activity, { state: p.state, days: p.days, note: p.note });
    rows.push(row(`${label}, proposed value (not confirmed by a reviewer)`, shown.text, { detail: shown.detail }));
    rows.push(row(`${label}, proposed by`, `${p.proposedBy ?? "Unknown"}${p.proposedAt ? ` on ${fmt.date(new Date(p.proposedAt))}` : ""}`));
    if (p.support) {
      const parts = [sourceKind[p.support.type] ?? "Source", p.support.title, p.support.url, p.support.datedAt ? `dated ${fmt.date(new Date(p.support.datedAt))}` : null].filter(Boolean);
      rows.push(row(`${label}, proposal support`, parts.join(" · ")));
    }
    const preview = waitWordingPreview(def, statementFact, stored, proposal);
    rows.push(row(`${label}, public statement if confirmed and published`, preview.changes ? preview.afterPublication ?? NOT_CONFIRMED : `${preview.current ?? NOT_CONFIRMED} (unchanged: the proposal does not change what the value means)`));
    const block = waitBlock(proposal, now);
    if (block) rows.push(row(`${label}, why this proposal can't be published`, block));
  }
  return rows;
}

// The digest binds a confirmation to the exact version, revision and every fact shown.
export const snapshotDigest = (payload) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");

export async function listingSnapshot(tx, versionId, now = new Date()) {
  const version = await tx.listingVersion.findUnique({ where: { id: versionId }, select: SELECT });
  if (!version) return null;
  const proposal = await currentProposal(tx, version.id);
  const waitProposals = await currentWaitProposals(tx, version.id);
  const reentryStatement = version.facts.find((f) => f.factKey === "REENTRY_ACCEPTANCE") ?? null;
  const place = version.programLocation;
  const displayable = version.sourceEvidence.filter((e) => e.excerptDisplayable).map((e) => e.id);
  const excerpts = displayable.length
    ? await tx.sourceEvidence.findMany({ where: { id: { in: displayable }, listingVersionId: version.id, excerptDisplayable: true, withdrawnAt: null }, select: { id: true, excerpt: true } })
    : [];
  const excerptById = new Map(excerpts.map((e) => [e.id, e.excerpt]));
  const profile = toProfileRecord({
    version, programLocation: place, program: place.program, organization: place.program.organization, location: place.location,
    facts: version.facts, waits: version.waitPeriods, family: version.familyFacts, employment: version.employmentFacts,
    transport: version.transportFacts, accessibility: version.accessibilityFacts, aid: version.aidFacts, evidence: [],
  });
  const listing = profile.listing;
  const cost = fmt.recurringCostDetail(recurringCostSummary(listing.recurringCost));
  const section = (key, title, rows) => ({ key, title, rows });

  const sections = [
    section("identity", "Program and place", [
      row("Program", listing.programName), row("Operated by", listing.organizationName), row("Place", `${listing.city}, ${listing.state}`),
      row("Program type", fmt.category(listing.category)), row("Listing type", fmt.listingType(listing.listingType)),
      row("Intake status", fmt.intake(listing.intakeStatus), { unknown: listing.intakeStatus === "UNKNOWN" }),
    ]),
    section("editable", "Details an editor can change in a draft", [
      row("Overview", listing.summary ?? NOT_CONFIRMED, { unknown: !listing.summary }),
      row("Public phone", version.publicPhone?.trim() || "None recorded", { unknown: !version.publicPhone?.trim() }),
      row("Public website", version.publicWebsite?.trim() || "None recorded", { unknown: !version.publicWebsite?.trim() }),
      row("Mandatory recurring cost", cost.headline, { detail: cost.detail, unknown: listing.recurringCost.state === "UNKNOWN" }),
      row("Upfront charges", fmt.upfrontCost(upfrontCostSummary(listing.upfrontCost)), { unknown: listing.upfrontCost.state === "UNKNOWN" }),
    ]),
    section("reentry", "Reentry acceptance", reentryRows(version.reentryFact, proposal, now, reentryStatement)),
    section("statements", "Reviewed profile statements (public wording)", Object.keys(FACT_TOPICS).map((key) => {
      const fact = profile.facts[key];
      const stated = fact.state === "CONFIRMED" || fact.state === "CONDITIONAL";
      return row(FACT_TOPICS[key].label, fmt.fact(fact), { detail: fact.state === "CONDITIONAL" ? "Depends on conditions" : null, unknown: !stated });
    })),
    section("waits", "Waiting periods", WAIT_ACTIVITIES.flatMap((def) => waitRows(
      def, version.waitPeriods.find((w) => w.activity === def.activity) ?? null, listing.waits[def.activity], waitProposals.find((p) => p.activity === def.activity) ?? null,
      version.facts.find((f) => f.factKey === WAIT_DEFS.find((d) => d.activity === def.activity).factKey) ?? null, now,
    ))),
    section("household", "Who can live with a resident", HOUSEHOLD_TOPICS.map((t) => typed(FAMILY_LABELS[t], fmt.familyFactValue(t, listing.family[t]), listing.family[t].state))),
    section("work", "Entry and work shifts", [ENTRY_DEF, ...SHIFT_DEFS].map(({ topic }) => typed(EMPLOYMENT_LABELS[topic], fmt.employmentFactValue(topic, listing.employment[topic]), listing.employment[topic].state))),
    section("support", "Family and employment support", [
      ...FAMILY_SUPPORT_TOPICS.map((t) => typed(FAMILY_LABELS[t], fmt.familyFactValue(t, listing.family[t]), listing.family[t].state)),
      ...SUPPORT_DEFS.map(({ topic }) => typed(EMPLOYMENT_LABELS[topic], fmt.employmentFactValue(topic, listing.employment[topic]), listing.employment[topic].state)),
    ]),
    section("transport", "Transportation details", TRANSPORT_TOPICS.map((t) => typed(TRANSPORT_LABELS[t], fmt.transportFactValue(t, listing.transport[t]), listing.transport[t].state))),
    section("accessibility", "Individual accessibility features", ACCESS_TOPICS.map((t) => typed(ACCESS_LABELS[t], fmt.accessibilityFactValue(t, listing.accessibility[t]), listing.accessibility[t].state))),
    section("aid", "Financial assistance in the reviewed listing", AID_TOPICS.map((t) => typed(AID_LABELS[t], fmt.aidFactValue(t, listing.aid[t]), listing.aid[t].state))),
    section("provenance", "Version and provenance", [
      row("This version", `${STATUS[version.status] ?? version.status}, version ${version.versionNumber}, revision ${version.revision}`),
      row("Based on", version.baseVersion ? `Version ${version.baseVersion.versionNumber}, last valid confirmation ${fmt.date(version.baseVersion.lastValidConfirmationAt)}` : "None. This is the location's first listing: nothing was published before it"),
    ]),
  ];

  const sources = version.sourceEvidence.map((e) => {
    const record = toEvidenceRecord(e, excerptById.get(e.id) ?? null);
    return {
      field: fmt.evidenceField(e.fieldKey), kind: e.valueDigest ? "Recorded for the proposed value" : "Carried over from the base version",
      source: sourceKind[e.sourceType] ?? "Source", title: record.sourceTitle, url: record.sourceUrl,
      date: fmt.date(e.confirmedAt ?? e.retrievedAt), recordedBy: e.recordedBy?.displayName ?? null, excerpt: record.excerpt,
    };
  });
  const unknowns = sections.flatMap((s) => s.rows.filter((r) => r.unknown).map((r) => r.label));
  const payload = { version: version.id, revision: version.revision, sections, sources, unknowns };
  return {
    version: { id: version.id, number: version.versionNumber, revision: version.revision, status: version.status },
    sections, sources, unknowns, digest: snapshotDigest(payload),
  };
}
