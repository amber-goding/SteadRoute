// Shared rules for a participant's approval of a question and its entry into facility review (PRD sections 12, 13
// and 23). Used by the participant store (approval, Make changes) and the facility staff submission service.
import { createHash } from "node:crypto";

// The window to enter facility review: exactly 24 hours after approval (PRD section 12). The database CHECK on
// participant_inquiry_consents holds the same value. A transfer never restarts or extends it.
export const CONSENT_WINDOW_MS = 24 * 60 * 60 * 1000;

// Whether an open approval can still be used at `now`. At exactly approval + 24 hours it can no longer be used.
export const consentUsable = (consent, now) => +now < +consent.expiresAt;

// SHA-256 of exactly what the participant approved: the recipient program-location, the topic and the question text.
// Stored with the consent and compared again at queue entry, beside the draft revision, so altered content or a
// different recipient can never be submitted under it.
export function contentDigest({ programLocationId, topic, question }) {
  return createHash("sha256").update(JSON.stringify([programLocationId, topic, question]), "utf8").digest("hex");
}

// Facility review target (PRD section 13): two business days. The clock starts at queue entry, which is day zero in
// the responsible facility's time zone (initially America/Phoenix, which has no daylight saving time, so its offset is
// a fixed UTC-7). The due time is 5 PM on the second later business day: Monday to Friday, excluding configured
// holidays. No holiday calendar is configured yet, so `holidays` (Phoenix dates as "YYYY-MM-DD") is empty by default.
// The result is stored on the review item at queue entry and never recomputed, so a later transfer or claim keeps it.
export const REVIEW_BUSINESS_DAYS = 2;
const PHOENIX_OFFSET_MS = -7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_HOUR = 17;

export function reviewDueAt(start, { businessDays = REVIEW_BUSINESS_DAYS, holidays = new Set() } = {}) {
  const local = new Date(+start + PHOENIX_OFFSET_MS); // its UTC fields read as Phoenix wall-clock time
  let day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  for (let counted = 0; counted < businessDays;) {
    day += DAY_MS;
    const weekday = new Date(day).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !holidays.has(new Date(day).toISOString().slice(0, 10))) counted++;
  }
  return new Date(day + DUE_HOUR * 60 * 60 * 1000 - PHOENIX_OFFSET_MS);
}
