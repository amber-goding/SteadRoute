// The delivery schedule: a timer that asks the delivery service to attempt every delivery whose time has come (new,
// held and waiting, or backing off after an error). The deliveries are database rows, so a restart loses nothing and
// several processes can run this at once: each attempt takes the delivery's row lock and rechecks everything. Expiry and
// authority are checked at each attempt, not here. A failed sweep is logged by name and code only (no content) and the
// next tick tries again.
export function startDeliverySchedule({ deliverDue, logger = null, intervalMs = 60_000 }) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await deliverDue();
    } catch (error) {
      logger?.error("Delivery sweep failed", { errorName: error?.name, errorCode: error?.code });
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
