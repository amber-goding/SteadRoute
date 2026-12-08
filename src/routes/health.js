import { Router } from "express";

// Reports only the checks this process actually performs. Storage, email,
// scanning and scheduled jobs do not exist yet, so they are not listed. The
// hosted fictional demonstration profile adds its schema and fictional-data
// checks (src/hosted/checks.js); they run only after the database answers.
// Statuses and fixed reasons only: never names, counts or driver messages.
export function healthRouter({ checkDatabase, checkHosted }) {
  const router = Router();

  router.get("/health", async (req, res) => {
    const database = await checkDatabase();
    const checks = { database };
    if (checkHosted) {
      if (database.status === "pass") Object.assign(checks, await checkHosted());
      else Object.assign(checks, { schema: { status: "skipped", reason: "database unavailable" }, fictionalData: { status: "skipped", reason: "database unavailable" } });
    }
    const healthy = Object.values(checks).every((check) => check.status !== "fail") &&
      (!checkHosted || Object.values(checks).every((check) => check.status === "pass"));
    res.set("Cache-Control", "no-store");
    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "unavailable",
      checks,
    });
  });

  return router;
}
