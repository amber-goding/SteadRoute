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

const validDate = (value) => (value instanceof Date && !Number.isNaN(value.getTime()) ? value : null);

// The listing version's recorded review date (`reviewedAt`), as people see
// it. Result cards, the program profile and the "most recently reviewed"
// sort all use this one value. Null when it is missing.
//
// It is deliberately not the freshness date. A provider can validly confirm
// unchanged information long after the version was reviewed, so the last
// valid confirmation can be newer than the review. Expiry follows the
// confirmation (below); review labels and review order follow the review.
export function reviewDate(listing) {
  return validDate(listing?.reviewedAt);
}

// The last valid confirmation, which starts the day-60 clock.
export function confirmationDate(listing) {
  return validDate(listing?.lastValidConfirmationAt);
}

export function freshnessExpiresAt(listing) {
  const confirmed = confirmationDate(listing);
  if (confirmed === null) return null;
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
