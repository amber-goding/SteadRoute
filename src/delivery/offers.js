import { changed } from "../staff/common.js";

export const offerEvents = ["Offer", "Offer withdrawn", "Declined"];
export const latestOffer = replies => replies.findLast(r => offerEvents.includes(r.category));
export const fixedTerms = { body: true, category: true, conditions: true, arrival: true, deadline: true };
export const participantResponses = {
  orderBy: [{ respondedAt: "asc" }, { id: "asc" }],
  select: { kind: true, question: true, respondedAt: true, outcome: true, reason: true, deliveredAt: true,
    placements: { orderBy: { revision: "desc" }, take: 1, select: { transport: true, arrangements: true, cost: true, arrival: true, recordedAt: true } } },
};
export const deliveredResponses = {
  where: { outcome: "Approved", deliveredAt: { not: null } },
  orderBy: { respondedAt: "asc" }, select: { kind: true, question: true, deliveredAt: true },
};

export function offerFields(reply, now) {
  if (reply.category !== "Offer") return {};
  const conditions = typeof reply.conditions === "string" && reply.conditions.trim();
  const arrival = typeof reply.arrival === "string" && reply.arrival.trim();
  if (!conditions || !arrival || conditions.length > 500 || arrival.length > 500) {
    throw changed("Enter the offer conditions and arrival instructions, up to 500 characters each.");
  }
  let deadline = null;
  if (reply.deadline !== undefined && reply.deadline !== "") {
    const raw = reply.deadline;
    // The form labels the time zone explicitly. Phoenix has a fixed UTC-7 offset.
    if (typeof raw !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(raw)) throw changed("Enter a valid deadline in Arizona time.");
    deadline = new Date(raw + ":00-07:00");
    if (!(deadline > now) || new Date(+deadline - 7 * 3600000).toISOString().slice(0, 16) !== raw) throw changed("Use a future date and time in Arizona.");
  }
  return { conditions, arrival, deadline };
}

export async function currentOffer(tx, inboxItemId) {
  return tx.providerReply.findFirst({
    where: { inboxItemId, category: { in: offerEvents }, outcome: "Approved", deliveredAt: { not: null } },
    orderBy: { sequence: "desc" }, select: { id: true, category: true, deadline: true, sequence: true },
  });
}

// In-app reminders only. Both Railway listeners may tick. The key prevents duplicate notifications.
// Select only the current delivered version and only the current window after downtime.
export async function postOfferReminders(db, now) {
  return db.$executeRaw`
    INSERT INTO offer_reminders (offer_id, hours, due_at, posted_at)
    SELECT r.id, window_hours, r.deadline - window_hours * interval '1 hour', ${now}::timestamptz
    FROM provider_replies r CROSS JOIN unnest(ARRAY[48,24,0]) AS w(window_hours)
    WHERE r.category='Offer' AND r.outcome='Approved' AND r.delivered_at IS NOT NULL
      AND r.deadline - window_hours * interval '1 hour' > r.delivered_at
      AND r.deadline - window_hours * interval '1 hour' <= ${now}::timestamptz
      AND (window_hours=0 OR r.deadline - (window_hours-24) * interval '1 hour' > ${now}::timestamptz)
      AND NOT EXISTS (SELECT 1 FROM delivery_withdrawals d WHERE d.inbox_item_id=r.inbox_item_id)
      AND NOT EXISTS (SELECT 1 FROM provider_replies n WHERE n.inbox_item_id=r.inbox_item_id AND n.sequence>r.sequence
        AND n.category IN ('Offer','Offer withdrawn','Declined') AND n.outcome='Approved')
      AND NOT EXISTS (SELECT 1 FROM offer_responses a WHERE a.offer_id=r.id AND
        (a.kind='Decline' OR (a.kind='Proceed' AND (a.outcome IS NULL OR a.outcome='Approved'))))
    ON CONFLICT (offer_id,hours) DO NOTHING
  `;
}
