import { Router } from "express";

// Reports only the checks this process actually performs. Storage, email,
// scanning and scheduled jobs do not exist yet, so they are not listed.
export function healthRouter({ checkDatabase }) {
  const router = Router();

  router.get("/health", async (req, res) => {
    const database = await checkDatabase();
    const healthy = database.status !== "fail";
    res.set("Cache-Control", "no-store");
    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "unavailable",
      checks: { database },
    });
  });

  return router;
}
