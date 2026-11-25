// Publication freshness (PRD section 9), enforced at the search action.
//
// The freshness clock starts at the last valid confirmation of the currently
// published information: a provider's valid confirmation, or a completed
// human review for a research listing. At day 60 without a newer valid
// confirmation, the listing is temporarily unpublished. Search therefore
// hides a listing from the moment `now` reaches lastValidConfirmationAt plus
// 60 days (exact elapsed time; Arizona observes no daylight saving time), and
// never shows a published listing whose confirmation date is missing.
//
// This does not depend on a scheduled job having run. Day-30 requests,
// weekly reminders, unpublishing records and reviewer reinstatement belong
// to milestone 4.

export const FRESHNESS_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

function requireDate(now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("A valid `now` Date is required to check listing freshness.");
  }
  return now;
}

export function freshnessExpiresAt(listing) {
  const confirmed = listing?.lastValidConfirmationAt;
  if (!(confirmed instanceof Date) || Number.isNaN(confirmed.getTime())) return null;
  return new Date(confirmed.getTime() + FRESHNESS_DAYS * DAY_MS);
}

export function isFresh(listing, now) {
  requireDate(now);
  const expiresAt = freshnessExpiresAt(listing);
  return expiresAt !== null && now.getTime() < expiresAt.getTime();
}

// Listings whose last valid confirmation is at or before this instant are
// past day 60 as of `now`. Database queries keep confirmations strictly after it.
export function freshnessCutoff(now) {
  requireDate(now);
  return new Date(now.getTime() - FRESHNESS_DAYS * DAY_MS);
}
