// Waiting-period facts and filters (PRD section 10, restrictions).
//
// Each listing version may record, for each activity, how long after arrival
// a resident must wait: work start, personal outings, visitors and phone use.
// The facts are typed and separate from the reviewed profile wording, so
// matching never reads display text.
//
// States:
// - CONFIRMED: a confirmed number of days. Zero means confirmed immediate
//   access for that activity.
// - CONDITIONAL: depends on stated conditions (for example "by arrangement").
// - INDEFINITE: there is a wait with no set end.
// - UNKNOWN: not confirmed. A missing row means the same.
// A note may explain a condition, or a limitation that does not change the
// start timing (Desert Crossing: work may begin immediately, but overnight
// shifts need approval). Notes are shown, never matched.
//
// A filter is the person's own maximum: any whole number of days from 0
// (immediately) up to the PostgreSQL integer limit, inclusive; blank means
// any wait. Only a CONFIRMED wait can satisfy it. UNKNOWN, CONDITIONAL and
// INDEFINITE waits are left out unless the person explicitly chooses to
// include unconfirmed waits, and then they are marked.

export const WAIT_ACTIVITIES = Object.freeze([
  Object.freeze({ activity: "WORK_START", field: "waitWork", label: "Work", noun: "work" }),
  Object.freeze({ activity: "PERSONAL_OUTINGS", field: "waitOutings", label: "Personal outings", noun: "personal outings" }),
  Object.freeze({ activity: "VISITORS", field: "waitVisitors", label: "Visitors", noun: "visitors" }),
  Object.freeze({ activity: "PHONE_USE", field: "waitPhone", label: "Phone use", noun: "phone use" }),
]);

export const WAIT_STATES = Object.freeze(["UNKNOWN", "CONFIRMED", "CONDITIONAL", "INDEFINITE"]);

// The largest number of days PostgreSQL's integer column holds. It bounds
// both stored confirmed waits and a person's maximum; there is no shorter,
// policy-based cap.
export const MAX_WAIT_DAYS = 2_147_483_647;

export const UNKNOWN_WAIT = Object.freeze({ state: "UNKNOWN", days: null, note: null });

const hasText = (value) => typeof value === "string" && value.trim() !== "";

// Reads a person's maximum wait for one activity.
// Returns { days } (null for blank, meaning any wait) or { problem }:
// "format" for anything but plain digits (negative, fractional, words,
// signs, exponents, inner spaces), or "too-large" above MAX_WAIT_DAYS.
// Leading zeros are allowed ("007" is 7). Surrounding spaces are ignored.
export function parseWaitDays(input) {
  const text = typeof input === "string" ? input.trim() : "";
  if (text === "") return { days: null };
  if (!/^[0-9]+$/.test(text)) return { problem: "format" };
  const digits = text.replace(/^0+(?=[0-9])/, "");
  if (digits.length > String(MAX_WAIT_DAYS).length || Number(digits) > MAX_WAIT_DAYS) return { problem: "too-large" };
  return { days: Number(digits) };
}

// One stored row to its public shape. Anything incomplete or malformed is
// unknown: a confirmed wait needs a whole number of days from 0 to
// MAX_WAIT_DAYS, and a conditional or indefinite wait needs its explanation.
export function normalizeWait(row) {
  if (!row) return UNKNOWN_WAIT;
  const note = hasText(row.note) ? row.note.trim() : null;
  if (row.state === "CONFIRMED" && Number.isSafeInteger(row.days) && row.days >= 0 && row.days <= MAX_WAIT_DAYS) {
    return Object.freeze({ state: "CONFIRMED", days: row.days, note });
  }
  if ((row.state === "CONDITIONAL" || row.state === "INDEFINITE") && note !== null) {
    return Object.freeze({ state: row.state, days: null, note });
  }
  return UNKNOWN_WAIT;
}

// Every activity, with a missing or unusable row as unknown.
export function waitsFrom(rows = []) {
  const waits = {};
  for (const { activity } of WAIT_ACTIVITIES) waits[activity] = UNKNOWN_WAIT;
  for (const row of rows) {
    if (row && row.activity in waits) waits[row.activity] = normalizeWait(row);
  }
  return Object.freeze(waits);
}

// "within" | "over" | "unconfirmed" for an inclusive maximum in days.
export function waitOutcome(wait, maxDays) {
  if (wait?.state !== "CONFIRMED" || !Number.isSafeInteger(wait.days)) return "unconfirmed";
  return wait.days <= maxDays ? "within" : "over";
}

// The applied maximum for each activity, or null when blank.
export function noWaitLimits() {
  const limits = {};
  for (const { activity } of WAIT_ACTIVITIES) limits[activity] = null;
  return limits;
}

export function appliedWaitActivities(criteria) {
  return WAIT_ACTIVITIES.filter(({ activity }) => Number.isSafeInteger(criteria?.maxWaitDays?.[activity]));
}
