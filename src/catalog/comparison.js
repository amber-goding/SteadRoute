import { isProgramLocationId } from "./profile.js";

export const MAX_COMPARISON = 3;

// Form state is temporary and untrusted. Keep IDs in selection order.
export function readComparisonIds(value) {
  if (typeof value !== "string" || value.length > MAX_COMPARISON * 37 - 1) return [];
  return [...new Set(value.split(",").filter(isProgramLocationId))];
}

export function updateComparison({ selected, matching, toggle, replacement, remove }) {
  if (selected.includes(remove)) return { selected: selected.filter((id) => id !== remove) };
  if (typeof toggle !== "string") return { selected };
  if (replacement === undefined && selected.includes(toggle)) {
    return { selected: selected.filter((id) => id !== toggle) };
  }
  if (!matching.has(toggle) || selected.includes(toggle)) return { selected, unavailable: true };
  if (replacement !== undefined) {
    if (selected.length !== MAX_COMPARISON || !selected.includes(replacement)) {
      return { selected, unavailable: true };
    }
    return { selected: selected.map((id) => (id === replacement ? toggle : id)) };
  }
  if (selected.length === MAX_COMPARISON) return { selected, pending: toggle };
  return { selected: [...selected, toggle] };
}
