// Program profiles: one page per program-location (PRD section 10).
//
// GET /programs/:id opens a profile directly. POST /programs/:id opens it from
// a results page: the body carries the applied search (filters and sort) in
// the hidden "applied" field, so the profile can offer Back to results
// without putting criteria in any URL. The program-location ID in the path is
// not a search criterion.
//
// Visibility is the search rule, checked at this request with one clock
// reading: a program-location that is not published, not in Arizona or past
// day 60 gets the same 404 page as one that does not exist.
import { Router } from "express";
import { findVisibleProfile, interactionAvailability, PROFILE_SECTIONS, FACT_TOPICS, factKeysFor } from "../catalog/profile.js";
import { parseAppliedCriteria, toQueryString } from "../catalog/search.js";
import { recurringCostSummary, upfrontCostSummary } from "../catalog/costs.js";
import { readForm, firstText } from "./search.js";
import { AID_GROUPS, AID_LABELS, aidTopicsIn } from "../catalog/aid.js";
import { ACCESS_GROUPS, ACCESS_LABELS, accessTopicsIn } from "../catalog/accessibility.js";
import { TRANSPORT_LABELS, TRANSPORT_TOPICS } from "../catalog/transportation.js";
import { EMPLOYMENT_LABELS, ENTRY_DEF, SHIFT_DEFS, SUPPORT_DEFS } from "../catalog/employment.js";
import { FAMILY_LABELS, HOUSEHOLD_TOPICS, SUPPORT_TOPICS } from "../catalog/family.js";
import { readComparisonIds } from "../catalog/comparison.js";
import { readSavedAction } from "../participant/saved-programs.js";
import { NO_INQUIRY_DRAFTS } from "../participant/inquiry-drafts.js";
import { NO_APPLICATION_DRAFTS } from "../participant/application-drafts.js";

export function programRouter({ catalog, placeIndex, saved, inquiries = NO_INQUIRY_DRAFTS, applications = NO_APPLICATION_DRAFTS }) {
  const router = Router();

  async function renderProfile(req, res, applied, outcome = null) {
    const now = catalog.now();
    const profile = await findVisibleProfile(catalog, req.params.id, { now });
    // The page may carry the applied search, and which program someone
    // viewed can be sensitive on a shared device.
    res.set("Cache-Control", "no-store");
    const appliedQuery = applied ? toQueryString(applied) : null;
    const selected = readComparisonIds(req.body?.comparison);
    const fromComparison = req.body?.from === "compare" && selected.includes(req.params.id);
    const shared = {
      currentSection: "program",
      catalogIsDemo: catalog.isDemo,
      simulatedDate: catalog.simulatedDate ?? null,
      appliedQuery,
      comparisonValue: selected.join(","),
      fromComparison,
    };

    // After a save or removal this is the state read back from the store.
    if (outcome?.viewer) shared.saved = outcome.viewer;
    if (!profile) {
      res.status(404).render("program-unavailable", { ...shared, pageTitle: "Program not available" });
      return;
    }
    const ask = await inquiries.forProfile(req, profile);
    const apply = await applications.forProfile(req, profile);
    res.status(outcome?.status ?? 200).render("program", {
      ...shared,
      pageTitle: `${profile.listing.programName}: Program profile`,
      profile,
      listing: profile.listing,
      cost: recurringCostSummary(profile.listing.recurringCost),
      upfront: upfrontCostSummary(profile.listing.upfrontCost),
      availability: interactionAvailability(profile, { questionProblem: ask?.program ?? null, applicationProblem: apply?.program ?? null, applicationDrafts: !!apply }),
      // The program's effective question availability and the signed-in participant's question draft for this program,
      // or whether one can be started (null without question drafts, as in the in-memory demonstration).
      ask,
      // The signed-in participant's application draft for this program, or whether one can be started (null without
      // application drafts).
      apply,
      sections: PROFILE_SECTIONS,
      factTopics: FACT_TOPICS,
      factKeysFor,
      familyLabels: FAMILY_LABELS,
      householdTopics: HOUSEHOLD_TOPICS,
      supportTopics: SUPPORT_TOPICS,
      employmentLabels: EMPLOYMENT_LABELS,
      transportLabels: TRANSPORT_LABELS,
      accessGroups: ACCESS_GROUPS,
      aidGroups: AID_GROUPS,
      aidLabels: AID_LABELS,
      aidTopicsIn,
      accessLabels: ACCESS_LABELS,
      accessTopicsIn,
      transportTopics: TRANSPORT_TOPICS,
      employmentWorkTopics: [ENTRY_DEF.topic, ...SHIFT_DEFS.map((def) => def.topic)],
      employmentSupportTopics: SUPPORT_DEFS.map((def) => def.topic),
    });
  }

  router.get("/programs/:id", saved.attach, async (req, res) => {
    await renderProfile(req, res, null);
  });

  router.post("/programs/:id", readForm, saved.attach, async (req, res) => {
    const applied = parseAppliedCriteria(req.body?.applied, placeIndex);
    let outcome = null;
    if (firstText(req.body?.intent) === "saved") {
      // The program in the path is the only one this page can save or remove.
      const request = readSavedAction(req.body);
      const target = request?.programLocationId === req.params.id ? request : { action: "save", programLocationId: "" };
      outcome = await saved.act(req, { ...target, csrf: firstText(req.body?.csrf) });
    }
    await renderProfile(req, res, applied, outcome);
  });

  return router;
}
