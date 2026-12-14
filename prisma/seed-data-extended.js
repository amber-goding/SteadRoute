// The core fictional seed plus the additional demonstration listings (prisma/seed-data-showcase.js).
//
// Used by the places that present the demonstration: the local demo catalog (`npm run dev`), the local preview
// launcher, and the development seed. The core seed (prisma/seed-data.js) stays the fixed four-program baseline
// that the automated tests and the hosted baseline verification are written against.
import * as core from "./seed-data.js";
import * as showcase from "./seed-data-showcase.js";

const LISTING_TABLES = [
  "organizations", "programs", "locations", "programLocations", "listingVersions", "sourceEvidence", "listingFacts",
  "listingWaitPeriods", "listingFamilyFacts", "listingEmploymentFacts", "listingTransportFacts",
  "listingAccessibilityFacts", "listingAidFacts", "listingReentryFacts",
];

export const extended = Object.freeze({
  ...core,
  ...Object.fromEntries(LISTING_TABLES.map((table) => [table, [...core[table], ...showcase[table]]])),
});

export { showcaseIds } from "./seed-data-showcase.js";
