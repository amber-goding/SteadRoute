// Shared by the facility-scoped staff services (workspaces.js, capabilities.js).

// kind: "session" (no current session), "denied" (not authorized; one uniform answer, so a response
// never confirms that another facility's record exists), "invalid" (fix the form) or "changed"
// (the record moved on; check its current status).
export class StaffProblem extends Error {
  constructor(kind, message, fields = {}) {
    super(message);
    this.kind = kind;
    this.fields = fields;
  }
}

export const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const denied = () => new StaffProblem("denied", "This workspace isn't available.");
export const changed = (message = "This assignment changed. Check its current status.") => new StaffProblem("changed", message);

export function holds(actor, group, facilityId) {
  return actor.assignments.some((g) => g.permissionGroup === group && g.scopeType === "FACILITY" && g.facilityId === facilityId);
}

export function reasonText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length >= 1 && text.length <= 500 && !/[\x00-\x1f\x7f]/.test(text) ? text : "";
}

// The displayed state of an assignment row at `now`. SUSPENDED wins over its dates.
export function stateOf(row, now) {
  if (row.status === "SUSPENDED") return { key: "suspended", label: "Suspended" };
  if (row.effectiveFrom && row.effectiveFrom > now) return { key: "pending", label: "Not yet effective" };
  if (row.effectiveUntil && row.effectiveUntil <= now) return { key: "expired", label: "Expired" };
  return { key: "active", label: "Active" };
}
