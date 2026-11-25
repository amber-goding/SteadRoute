import express, { Router } from "express";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formValuesFor, isSearchable, RADIUS_OPTIONS, MAX_PLACE_LENGTH } from "../catalog/search.js";
import { DEMO_REFERENCE_POINTS_NOTICE } from "../catalog/reference-points.js";
import { hasCoordinates } from "../catalog/geo.js";
import { plural } from "../catalog/format.js";

const MAX_APPLIED_LENGTH = 500;

// Search criteria travel only in POST bodies, never in URLs, so a
// destination or budget is not left in a shared device's browser history.
// The form has a handful of short fields, so the limits are small.
const readForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 20 });

const firstText = (value) => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : null;
};

// The form carries the last applied search in a hidden "applied" field so a
// failed submission or Cancel changes can return to it. Absent means no
// search has been applied; an empty value is an applied search with no
// criteria (all of Arizona). It is untrusted input and goes through exactly
// the same validation as the visible fields.
function previousCriteria(value, placeIndex) {
  const raw = firstText(value);
  if (raw === null || raw.length > MAX_APPLIED_LENGTH) return null;
  const params = new URLSearchParams(raw);
  const parsed = readSearchForm(
    { place: params.get("place") ?? "", radius: params.get("radius") ?? "", maxWeekly: params.get("maxWeekly") ?? "", unknownCost: params.get("unknownCost") ?? "" },
    placeIndex,
  );
  return parsed.errors.length === 0 ? parsed.criteria : null;
}

function titleFor({ errors, applied, search }) {
  if (errors.length > 0) return applied ? "Error: Housing search results" : "Error: Housing search";
  if (search.counts.total === 0) return "No matching programs: Housing search results";
  return `${plural(search.counts.total, "program", "programs")}: Housing search results`;
}

export function searchRouter({ catalog, placeIndex }) {
  const router = Router();
  const shared = {
    currentSection: "search",
    radiusOptions: RADIUS_OPTIONS,
    maxPlaceLength: MAX_PLACE_LENGTH,
    placeIndex,
    catalogIsDemo: catalog.isDemo,
    simulatedDate: catalog.simulatedDate ?? null,
    referenceNotice: placeIndex.isDemo ? DEMO_REFERENCE_POINTS_NOTICE : null,
  };

  async function renderResults(res, { values, errors, applied, showingPrevious }) {
    // One clock reading per request: freshness for results and every count.
    const now = catalog.now();
    const listings = await catalog.listPublished({ now });
    const search = applied ? searchListings(listings, applied, { now }) : null;
    const broadening = search && search.counts.total === 0 ? broadeningOptions(listings, applied, { now }) : [];
    const unmappedCount = listings.filter((l) => isSearchable(l, now) && !hasCoordinates(l)).length;

    // A destination search can be sensitive on a shared device.
    res.set("Cache-Control", "no-store");
    res.render("results", {
      ...shared,
      pageTitle: titleFor({ errors, applied, search }),
      values,
      errors,
      applied,
      appliedQuery: applied ? toQueryString(applied) : null,
      showingPrevious,
      search,
      broadening,
      unmappedCount,
      scripts: ["/assets/js/search-form.js"],
    });
  }

  router.get("/", (req, res) => {
    res.render("home", { ...shared, pageTitle: null, values: formValuesFor(null), errors: [] });
  });

  // Browsing all of Arizona. Query parameters are ignored on purpose:
  // criteria are never read from (or written to) URLs.
  router.get("/search", async (req, res) => {
    const { criteria } = readSearchForm({}, placeIndex);
    await renderResults(res, { values: formValuesFor(criteria), errors: [], applied: criteria, showingPrevious: false });
  });

  router.post("/search", readForm, async (req, res) => {
    const body = req.body ?? {};
    const previous = previousCriteria(body.applied, placeIndex);

    if (firstText(body.intent) === "cancel") {
      // Discard unapplied edits and show the applied search again.
      if (!previous) {
        res.redirect(303, "/");
        return;
      }
      await renderResults(res, { values: formValuesFor(previous), errors: [], applied: previous, showingPrevious: false });
      return;
    }

    const submitted = readSearchForm(body, placeIndex);
    if (submitted.criteria) {
      await renderResults(res, { values: submitted.values, errors: [], applied: submitted.criteria, showingPrevious: false });
      return;
    }
    // Invalid: keep what was typed, apply nothing new, and keep showing the
    // last applied search if there was one.
    await renderResults(res, { values: submitted.values, errors: submitted.errors, applied: previous, showingPrevious: previous !== null });
  });

  return router;
}
