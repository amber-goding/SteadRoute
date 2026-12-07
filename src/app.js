import { randomUUID } from "node:crypto";
import express from "express";
import helmet from "helmet";
import { searchRouter } from "./routes/search.js";
import { programRouter } from "./routes/programs.js";
import { compareRouter } from "./routes/compare.js";
import { healthRouter } from "./routes/health.js";
import { participantRouter } from "./routes/participant.js";
import { demoStaffRouter } from "./routes/demo-staff.js";
import { professionalRouter } from "./routes/professional.js";
import { professionalEnrollmentRouter } from "./routes/professional-enrollment.js";
import { staffRouter } from "./routes/staff.js";
import { providerRouter } from "./routes/provider.js";
import { NO_SAVED_PROGRAMS } from "./participant/saved-programs.js";
import { isLocalBrowser } from "./auth/browser-tokens.js";
import { closedAreasRouter } from "./routes/closed-areas.js";
import { notFoundHandler, errorHandler } from "./middleware/errors.js";
import { createPlaceIndex } from "./catalog/reference-points.js";
import * as fmt from "./catalog/format.js";

// Builds the application without listening, so tests can exercise it
// in-process. `catalog` supplies published listings (demo fixtures or the
// database). `extraRoutes` exists for tests that need a controlled failure
// route mounted before the 404 and error handlers; production never passes it.
export function createApp({ config, logger, checkDatabase, catalog, placeIndex = createPlaceIndex(), participantAuth, participantEnrollment, savedPrograms, professionalAuth, professionalEnrollment, staffWorkspaces, providerWorkspaces, approvedDemoWorkstation = false, extraRoutes } = {}) {
  if (!config || !logger || !checkDatabase || !catalog || typeof catalog.now !== "function" || typeof catalog.getProfile !== "function") {
    throw new Error("createApp requires config, logger, checkDatabase and a catalog with a clock (catalog.now) and profile lookup (catalog.getProfile).");
  }

  const app = express();
  app.set("env", config.nodeEnv);
  app.disable("x-powered-by");
  app.set("views", config.viewsDir);
  app.set("view engine", "ejs");
  if (config.isProduction) app.enable("view cache");
  app.locals.siteName = "SteadRoute";
  app.locals.fmt = fmt;
  app.locals.participantAccess = !!participantAuth;

  app.use(securityHeaders(config));
  app.use(requestContext(logger));

  app.use(
    "/assets",
    express.static(config.publicDir, {
      dotfiles: "ignore",
      index: false,
      redirect: false,
      maxAge: config.isProduction ? "1h" : 0,
    }),
  );

  // Saved programs need participant sign-in. Without it the pages show no save controls.
  const saved = participantAuth && savedPrograms ? savedPrograms : NO_SAVED_PROGRAMS;
  app.use(searchRouter({ catalog, placeIndex, saved }));
  app.use(programRouter({ catalog, placeIndex, saved }));
  app.use(compareRouter({ catalog, placeIndex, saved }));
  app.use(healthRouter({ checkDatabase }));
  if (participantAuth) app.use("/participant", participantRouter(participantAuth, config, participantEnrollment, saved));
  if (professionalAuth && (!professionalAuth.isDemo || (!config.isProduction && config.catalogSource === "demo"))) {
    // Fictional enrollment demo: enrollment, recovery and the facility workspaces share one workstation
    // gate and one session. Production and database mode never reach this branch.
    const demoWorkspaces = !!staffWorkspaces && professionalAuth.isDemo && !config.isProduction && config.catalogSource === "demo";
    const demoProviderWorkspaces = !!providerWorkspaces && professionalAuth.isDemo && !config.isProduction && config.catalogSource === "demo";
    if (professionalAuth.mixedWorkstation) {
      app.use(["/professional", "/staff", "/provider"], (req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (approvedDemoWorkstation && isLocalBrowser(req)) return next();
        return res.status(403).render("errors/doc-workstation", { pageTitle: "DOC workstation required" });
      });
      if (professionalEnrollment && professionalAuth.isDemo && !config.isProduction && config.catalogSource === "demo") {
        app.locals.professionalEnrollment = true;
        app.use("/professional/access", professionalEnrollmentRouter(professionalEnrollment, professionalAuth, config));
      }
      if (demoWorkspaces) app.use("/staff", staffRouter(professionalAuth, staffWorkspaces, config));
      if (demoProviderWorkspaces) app.use("/provider", providerRouter(professionalAuth, providerWorkspaces, config));
    }
    if (professionalAuth.workstationOnly) {
      app.use(["/staff", "/demo-staff", "/professional"], (req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (approvedDemoWorkstation && isLocalBrowser(req)) return next();
        return res.status(403).render("errors/doc-workstation", { pageTitle: "DOC workstation required" });
      });
      if (participantAuth?.isDemo && participantEnrollment) {
        app.use(demoStaffRouter(professionalAuth, config, participantAuth, participantEnrollment));
      }
    }
    app.use("/professional", professionalRouter(professionalAuth, config, {
      workspaces: professionalAuth.mixedWorkstation && demoWorkspaces ? staffWorkspaces : null,
      providerWorkspaces: professionalAuth.mixedWorkstation && demoProviderWorkspaces ? providerWorkspaces : null,
    }));
  }
  app.use(closedAreasRouter());
  if (extraRoutes) extraRoutes(app);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}

function securityHeaders(config) {
  const directives = {
    defaultSrc: ["'self'"],
    baseUri: ["'none'"],
    connectSrc: ["'self'"],
    fontSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'"],
  };
  if (config.isProduction) directives.upgradeInsecureRequests = [];

  const helmetMiddleware = helmet({
    contentSecurityPolicy: { useDefaults: false, directives },
    strictTransportSecurity: config.isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: "no-referrer" },
    xFrameOptions: { action: "deny" },
  });

  return (req, res, next) => {
    // No camera, microphone or location access: city/ZIP search never uses device GPS.
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    helmetMiddleware(req, res, next);
  };
}

function requestContext(logger) {
  return (req, res, next) => {
    const requestId = randomUUID();
    const started = process.hrtime.bigint();
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    res.on("finish", () => {
      // Path only: query strings can carry search criteria or identifiers.
      logger.info("request", {
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - started) / 1000000n),
      });
    });
    next();
  };
}
