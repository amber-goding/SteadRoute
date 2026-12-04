// Read-only fictional examples for the capstone queue. No application, task or participant exists
// behind them, and nothing can be claimed or opened.
export const queueExamples = Object.freeze({
  saguaro: Object.freeze({ title: "Application review", reference: "Saguaro example 01" }),
  juniper: Object.freeze({ title: "Transportation follow-up", reference: "Juniper example 01" }),
});

// Facilities without a fictional example show an honest empty queue.
export function examplesForFacility(code) {
  const example = queueExamples[String(code).toLowerCase()];
  return example ? [example] : [];
}
