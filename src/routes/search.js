import express, { Router } from "express";
import { readSearchForm, searchListings, broadeningOptions, toQueryString, formValuesFor, isSearchable, parseAppliedCriteria, sortOptionsFor, RADIUS_OPTIONS, MAX_PLACE_LENGTH, AUTOMATIC_SORT_LABELS } from "../catalog/search.js";
import { DEMO_REFERENCE_POINTS_NOTICE } from "../catalog/reference-points.js";
import { hasCoordinates } from "../catalog/geo.js";
import { plural } from "../catalog/format.js";
import { WAIT_ACTIVITIES, appliedWaitActivities } from "../catalog/waits.js";
import { AID_TOPIC_DEFS, AID_GROUPS, AID_LABELS, requestedAidTopics } from "../catalog/aid.js";
import { ACCESS_TOPIC_DEFS, ACCESS_GROUPS, ACCESS_LABELS, requestedAccessTopics } from "../catalog/accessibility.js";
import { TRANSPORT_TOPIC_DEFS, TRANSPORT_LABELS, requestedTransportTopics } from "../catalog/transportation.js";
import { ENTRY_DEF, SHIFT_DEFS, SUPPORT_DEFS, EMPLOYMENT_LABELS, requestedEmploymentTopics } from "../catalog/employment.js";
import { CHILD_BANDS, SUPPORT_CHOICES, FAMILY_LABELS, MAX_HOUSEHOLD_COUNT, requestedTopics } from "../catalog/family.js";
import { MAX_COMPARISON, readComparisonIds, updateComparison } from "../catalog/comparison.js";
import { readSavedAction } from "../participant/saved-programs.js";

// Search criteria travel only in POST bodies, never in URLs, so a
// destination or budget is not left in a shared device's browser history.
// The largest valid form has 53 fields (every filter, the hidden applied
// search and the intent) and stays well under 4 KB even with the longest
// values; a test posts it. The limits stay small so oversized bodies fail.
export const MAX_FORM_FIELDS = 64;
export const readForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: MAX_FORM_FIELDS });

export const firstText = (value) => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : null;
};

// Intents that show the applied search again from the hidden "applied"
// field: Cancel changes (discarding unapplied edits) and Back to results
// (from a program profile).
const RETURN_INTENTS = new Set(["cancel", "back"]);

// Saving or removing a program shows the applied search again (with its
// filters, sort and comparison) and the outcome of that change.
const SAVED_INTENT = "saved";

function titleFor({ errors, applied, search }) {
  if (errors.length > 0) return applied ? "Error: Housing search results" : "Error: Housing search";
  if (search.counts.total === 0) return "No matching programs: Housing search results";
  return `${plural(search.counts.total, "program", "programs")}: Housing search results`;
}

export function searchRouter({ catalog, placeIndex, saved }) {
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

  async function renderResults(res, { values, errors, applied, showingPrevious, comparison = [], change = {}, selectionOnly = false, status = 200, savedViewer }) {
    // One clock reading per request: freshness for results and every count.
    const now = catalog.now();
    const listings = await catalog.listPublished({ now });
    const search = applied ? searchListings(listings, applied, { now }) : null;
    const broadening = search && search.counts.total === 0 ? broadeningOptions(listings, applied, { now }) : [];
    const unmappedCount = listings.filter((l) => isSearchable(l, now) && !hasCoordinates(l)).length;
    const visible = new Map(listings.filter((listing) => isSearchable(listing, now)).map((listing) => [listing.programLocationId, listing]));
    const matching = new Set(search?.results.map(({ listing }) => listing.programLocationId));
    const selected = comparison.filter((id) => visible.has(id));
    const updated = updateComparison({ selected, matching, ...change });

    // A destination search can be sensitive on a shared device.
    res.set("Cache-Control", "no-store");
    const selection = {
      appliedQuery: applied ? toQueryString(applied) : null,
      comparisonValue: updated.selected.join(","),
      comparisonListings: updated.selected.map((id) => ({ listing: visible.get(id), matches: matching.has(id) })),
      comparisonLimit: MAX_COMPARISON,
      comparisonPending: updated.pending ? visible.get(updated.pending) : null,
      comparisonUnavailable: selected.length < comparison.length || updated.unavailable,
    };
    if (selectionOnly) return res.render("partials/comparison-update", selection);
    res.status(status).render("results", {
      ...shared,
      // After a save or removal this is the state read back from the store.
      ...(savedViewer ? { saved: savedViewer } : {}),
      pageTitle: titleFor({ errors, applied, search }),
      values,
      errors,
      applied,
      // Nearest first is offered only when the form has a destination.
      sortOptions: sortOptionsFor(values.place !== ""),
      automaticSortLabels: AUTOMATIC_SORT_LABELS,
      waitActivities: WAIT_ACTIVITIES,
      appliedWaits: applied ? appliedWaitActivities(applied) : [],
      childBands: CHILD_BANDS,
      supportChoices: SUPPORT_CHOICES,
      familyLabels: FAMILY_LABELS,
      maxHouseholdCount: MAX_HOUSEHOLD_COUNT,
      appliedFamilyTopics: applied ? requestedTopics(applied.family) : [],
      entryChoice: ENTRY_DEF,
      shiftChoices: SHIFT_DEFS,
      employmentSupportChoices: SUPPORT_DEFS,
      employmentLabels: EMPLOYMENT_LABELS,
      appliedEmploymentTopics: applied ? requestedEmploymentTopics(applied.employment) : [],
      transportChoices: TRANSPORT_TOPIC_DEFS,
      transportLabels: TRANSPORT_LABELS,
      appliedTransportTopics: applied ? requestedTransportTopics(applied.transport) : [],
      accessGroups: ACCESS_GROUPS,
      accessChoices: ACCESS_TOPIC_DEFS,
      accessLabels: ACCESS_LABELS,
      appliedAccessTopics: applied ? requestedAccessTopics(applied.accessibility) : [],
      aidGroups: AID_GROUPS,
      aidChoices: AID_TOPIC_DEFS,
      aidLabels: AID_LABELS,
      appliedAidTopics: applied ? requestedAidTopics(applied.aid) : [],
      showingPrevious,
      search,
      broadening,
      unmappedCount,
      ...selection,
      scripts: ["/assets/js/search-form.js"],
    });
  }

  router.get("/", saved.attach, (req, res) => {
    res.render("home", { ...shared, pageTitle: null, values: formValuesFor(null), errors: [], scripts: ["/assets/js/landing.js"] });
  });

  // Browsing all of Arizona. Query parameters are ignored on purpose:
  // criteria are never read from (or written to) URLs.
  router.get("/search", saved.attach, async (req, res) => {
    const { criteria } = readSearchForm({}, placeIndex);
    await renderResults(res, { values: formValuesFor(criteria), errors: [], applied: criteria, showingPrevious: false });
  });

  router.post("/search", readForm, saved.attach, async (req, res) => {
    const body = req.body ?? {};
    const previous = parseAppliedCriteria(body.applied, placeIndex);
    const comparison = readComparisonIds(body.comparison);
    const intent = firstText(body.intent);

    if (RETURN_INTENTS.has(intent) || intent === "comparison") {
      // Discard unapplied edits and show the applied search again, with its
      // filters and sort.
      if (!previous) {
        res.redirect(303, "/");
        return;
      }
      const change = intent === "comparison"
        ? { toggle: body.toggle, replacement: body.replacement, remove: body.remove }
        : {};
      await renderResults(res, { values: formValuesFor(previous), errors: [], applied: previous, showingPrevious: false, comparison, change,
        selectionOnly: intent === "comparison" && req.get("X-SteadRoute") === "comparison" });
      return;
    }

    if (intent === SAVED_INTENT) {
      if (!previous) {
        res.redirect(303, "/");
        return;
      }
      const request = readSavedAction(body) ?? { action: "save", programLocationId: "" };
      const outcome = await saved.act(req, { ...request, csrf: firstText(body.csrf) });
      await renderResults(res, {
        values: formValuesFor(previous), errors: [], applied: previous, showingPrevious: false, comparison,
        status: outcome.status, savedViewer: outcome.viewer ?? undefined,
      });
      return;
    }

    const submitted = readSearchForm(body, placeIndex);
    if (submitted.criteria) {
      await renderResults(res, { values: submitted.values, errors: [], applied: submitted.criteria, showingPrevious: false, comparison });
      return;
    }
    // Invalid: keep what was typed, apply nothing new, and keep showing the
    // last applied search if there was one.
    await renderResults(res, { values: submitted.values, errors: submitted.errors, applied: previous, showingPrevious: previous !== null, comparison });
  });

  return router;
}
