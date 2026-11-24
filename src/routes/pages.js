import { Router } from "express";

export function pagesRouter() {
  const router = Router();

  router.get("/", (req, res) => {
    res.render("home", { pageTitle: null });
  });

  return router;
}
