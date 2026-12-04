import { Router } from "express";

// Role workspaces stay closed until real sign-in and server-side
// authorization exist (milestone 3). Nothing in the request (headers,
// cookies, query strings or method) can open them; there is no role switch.
export const CLOSED_AREA_PREFIXES = Object.freeze(["/participant", "/professional", "/staff", "/demo-staff", "/provider", "/review", "/admin", "/workspace"]);

export function closedAreasRouter() {
  const router = Router();

  router.use([...CLOSED_AREA_PREFIXES], (req, res) => {
    res.set("Cache-Control", "no-store");
    res.status(403).render("errors/closed", { pageTitle: "Workspace not available" });
  });

  return router;
}
