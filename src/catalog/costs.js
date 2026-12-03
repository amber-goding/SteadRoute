// Mandatory recurring cost conversion and budget comparison (PRD section 10).
//
// Weekly amount = original amount converted by billing period:
//   daily x 7; weekly x 1; every two weeks / 2; every four weeks / 4;
//   calendar month x 12 / 52.
// Amounts are integer cents. The weekly amount is rounded to the nearest cent
// (halves round up), and the budget comparison uses exactly that rounded
// amount, so what a person sees always agrees with how it was filtered.
// A range uses its confirmed upper bound. Unknown or conditional costs never
// satisfy a budget and are never treated as zero. Upfront charges are kept
// separate and never added to the weekly amount.

export const WEEKLY_CONVERSIONS = Object.freeze({
  DAILY: Object.freeze({ numerator: 7, denominator: 1, billedLabel: "per day", rule: "× 7" }),
  WEEKLY: Object.freeze({ numerator: 1, denominator: 1, billedLabel: "per week", rule: null }),
  EVERY_TWO_WEEKS: Object.freeze({ numerator: 1, denominator: 2, billedLabel: "every two weeks", rule: "÷ 2" }),
  EVERY_FOUR_WEEKS: Object.freeze({ numerator: 1, denominator: 4, billedLabel: "every four weeks", rule: "÷ 4" }),
  CALENDAR_MONTH: Object.freeze({ numerator: 12, denominator: 52, billedLabel: "per calendar month", rule: "× 12 ÷ 52" }),
});

export function toWeeklyCents(cents, billingPeriod) {
  const conversion = WEEKLY_CONVERSIONS[billingPeriod];
  if (!conversion || !Number.isSafeInteger(cents) || cents < 0) return null;
  return Math.round((cents * conversion.numerator) / conversion.denominator);
}

// Summarizes the mandatory recurring cost for display and filtering.
// status: "confirmed" | "conditional" | "unknown".
export function recurringCostSummary(recurring) {
  const state = recurring?.state ?? "UNKNOWN";
  const period = recurring?.billingPeriod ?? null;
  const conversion = period ? WEEKLY_CONVERSIONS[period] : null;
  const maxCents = recurring?.maxCents ?? null;
  const minCents = recurring?.minCents ?? null;
  const base = {
    billingPeriod: period,
    basis: recurring?.basis ?? null,
    note: recurring?.note ?? null,
    originalMinCents: minCents,
    originalMaxCents: maxCents,
    conversionRule: conversion?.rule ?? null,
    billedLabel: conversion?.billedLabel ?? null,
  };

  if (state === "CONFIRMED" && maxCents !== null && conversion) {
    const weeklyMaxCents = toWeeklyCents(maxCents, period);
    const weeklyMinCents = minCents !== null ? toWeeklyCents(minCents, period) : weeklyMaxCents;
    if (weeklyMaxCents !== null && weeklyMinCents !== null) {
      return { ...base, status: "confirmed", weeklyMinCents, weeklyMaxCents };
    }
  }
  if (state === "CONDITIONAL") {
    const weeklyMaxCents = maxCents !== null && conversion ? toWeeklyCents(maxCents, period) : null;
    return { ...base, status: "conditional", weeklyMinCents: null, weeklyMaxCents };
  }
  // UNKNOWN, or a CONFIRMED record missing data the database should have
  // required: never guess and never treat as zero.
  return { ...base, status: "unknown", weeklyMinCents: null, weeklyMaxCents: null };
}

// The single weekly amount used to compare programs: the converted weekly
// cost of a confirmed charge (a range's upper bound), or null when the cost
// is unknown or conditional. The budget filter and the weekly-cost sort both
// use this value, so a program never sorts by a different amount than it is
// filtered on.
export function comparableWeeklyCents(summary) {
  return summary.status === "confirmed" ? summary.weeklyMaxCents : null;
}

// "within" | "over" | "unknown". Only a confirmed cost can satisfy a budget.
export function budgetOutcome(summary, maxWeeklyCents) {
  const weeklyCents = comparableWeeklyCents(summary);
  if (weeklyCents === null) return "unknown";
  return weeklyCents <= maxWeeklyCents ? "within" : "over";
}

// status: "confirmed" | "conditional" | "unknown"
export function upfrontCostSummary(upfront) {
  const state = upfront?.state ?? "UNKNOWN";
  const cents = upfront?.cents ?? null;
  const note = upfront?.note ?? null;
  if (state === "CONFIRMED" && cents !== null) return { status: "confirmed", cents, note };
  if (state === "CONDITIONAL") return { status: "conditional", cents, note };
  return { status: "unknown", cents: null, note };
}
