import * as fmt from "./format.js";
import { recurringCostSummary, upfrontCostSummary } from "./costs.js";
import { WAIT_ACTIVITIES } from "./waits.js";
import { FAMILY_TOPICS, FAMILY_LABELS, requestedTopics } from "./family.js";
import { EMPLOYMENT_TOPIC_DEFS } from "./employment.js";
import { TRANSPORT_TOPIC_DEFS } from "./transportation.js";
import { ACCESS_TOPIC_DEFS } from "./accessibility.js";
import { AID_TOPIC_DEFS } from "./aid.js";

function reviewed(profile, key, label) {
  const fact = profile.facts[key];
  return { label, text: fmt.fact(fact), detail: fact.state === "CONDITIONAL" ? "Depends on conditions." : null };
}

function typed(definitions, facts, format, requested) {
  return definitions
    .filter(({ topic }) => facts[topic].state !== "UNKNOWN" || requested?.[topic] === true)
    .map(({ topic, label }) => ({ label, ...format(topic, facts[topic]) }));
}

function waits(listing, activities) {
  return WAIT_ACTIVITIES.filter(({ activity }) => activities.includes(activity))
    .map(({ activity, label }) => ({ label, ...fmt.waitValue(activity, listing.waits[activity]) }));
}

const FAMILY_DEFS = FAMILY_TOPICS.map((topic) => ({ topic, label: FAMILY_LABELS[topic] }));

export function comparisonTopics(profiles, criteria) {
  const familyNeeds = Object.fromEntries(requestedTopics(criteria?.family).map((topic) => [topic, true]));
  const definitions = [
    ["recurring", "Mandatory recurring cost", ({ listing }) => {
      const { headline, detail } = fmt.recurringCostDetail(recurringCostSummary(listing.recurringCost));
      return [{ text: headline, detail }];
    }],
    ["upfront", "Upfront and additional costs", (profile) => [
      { label: "Upfront", text: fmt.upfrontCost(upfrontCostSummary(profile.listing.upfrontCost)) },
      reviewed(profile, "ADDITIONAL_CHARGES", "Additional charges"),
    ]],
    ["eligibility", "Eligibility", (profile) => [
      reviewed(profile, "REENTRY_ACCEPTANCE", "Reentry acceptance"),
      reviewed(profile, "ADDITIONAL_CRITERIA", "Additional criteria"),
    ]],
    ["employment", "Employment rules", (profile) => [
      ...waits(profile.listing, ["WORK_START"]),
      ...typed(EMPLOYMENT_TOPIC_DEFS, profile.listing.employment, fmt.employmentFactValue, criteria?.employment),
      ...(profile.listing.waits.WORK_START.state === "UNKNOWN" && profile.facts.EMPLOYMENT.state !== "UNKNOWN"
        ? [reviewed(profile, "EMPLOYMENT", "Reviewed employment policy")]
        : []),
    ]],
    ["family", "Family contact and accommodation", (profile) => [
      ...waits(profile.listing, ["VISITORS"]),
      reviewed(profile, "FAMILY_HOUSING", "Family housing"),
      ...typed(FAMILY_DEFS, profile.listing.family, fmt.familyFactValue, familyNeeds),
    ]],
    ["restrictions", "Daily restrictions", ({ listing }) => waits(listing, ["PERSONAL_OUTINGS", "PHONE_USE"])],
    ["services", "Services and transportation", (profile) => [
      reviewed(profile, "SERVICES", "Services"),
      reviewed(profile, "TRANSPORTATION", "Transportation"),
      ...typed(TRANSPORT_TOPIC_DEFS, profile.listing.transport, fmt.transportFactValue, criteria?.transport),
    ]],
    ["accessibility", "Accessibility", (profile) => [
      reviewed(profile, "ACCESSIBILITY", "Accessibility features"),
      ...typed(ACCESS_TOPIC_DEFS, profile.listing.accessibility, fmt.accessibilityFactValue, criteria?.accessibility),
    ]],
    ["aid", "Insurance and financial assistance", (profile) => [
      reviewed(profile, "INSURANCE", "Insurance"),
      reviewed(profile, "HOUSING_COST_ASSISTANCE", "Housing-cost assistance"),
      ...typed(AID_TOPIC_DEFS, profile.listing.aid, fmt.aidFactValue, criteria?.aid),
    ]],
    ["source", "Intake and information source", ({ listing }) => [
      { label: "Intake", text: fmt.intake(listing.intakeStatus) },
      { label: "Listing type", text: fmt.listingType(listing.listingType), detail: fmt.reviewLabel(listing) },
    ]],
  ];
  return definitions.map(([id, heading, facts]) => ({
    id,
    heading,
    columns: profiles.map((profile) => ({ name: profile.listing.programName, rows: facts(profile) })),
  }));
}
