import { Router } from "express";
import { readComparisonIds } from "../catalog/comparison.js";
import { comparisonTopics } from "../catalog/comparison-facts.js";
import { findVisibleProfile } from "../catalog/profile.js";
import { parseAppliedCriteria, toQueryString } from "../catalog/search.js";
import { readForm } from "./search.js";

export function compareRouter({ catalog, placeIndex, saved }) {
  const router = Router();

  async function renderComparison(req, res) {
    const applied = parseAppliedCriteria(req.body?.applied, placeIndex);
    const selected = readComparisonIds(req.body?.comparison);
    const now = catalog.now();
    const profiles = [];
    for (const id of selected) {
      const profile = await findVisibleProfile(catalog, id, { now });
      if (profile) profiles.push(profile);
    }

    res.set("Cache-Control", "no-store");
    res.render("compare", {
      pageTitle: "Compare programs",
      currentSection: "compare",
      catalogIsDemo: catalog.isDemo,
      simulatedDate: catalog.simulatedDate ?? null,
      appliedQuery: applied ? toQueryString(applied) : null,
      comparisonValue: profiles.map(({ listing }) => listing.programLocationId).join(","),
      profiles,
      unavailable: selected.length > profiles.length,
      topics: profiles.length >= 2 ? comparisonTopics(profiles, applied) : [],
    });
  }

  router.get("/compare", saved.attach, renderComparison);
  router.post("/compare", readForm, saved.attach, renderComparison);
  return router;
}
