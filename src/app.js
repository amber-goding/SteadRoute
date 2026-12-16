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
import { participantAccessRouter } from "./routes/participant-access.js";
import { providerRouter } from "./routes/provider.js";
import { NO_SAVED_PROGRAMS } from "./participant/saved-programs.js";
import { NO_INQUIRY_DRAFTS } from "./participant/inquiry-drafts.js";
import { NO_APPLICATION_DRAFTS } from "./participant/application-drafts.js";
import { isLocalBrowser } from "./auth/browser-tokens.js";
import { closedAreasRouter } from "./routes/closed-areas.js";
import { professionalCookiesFor } from "./routes/professional.js";
import { requireWorkstation, workstationRouter, workstationStatus } from "./hosted/workstation.js";
import { presenterRouter } from "./hosted/presenter.js";
import { notFoundHandler, errorHandler } from "./middleware/errors.js";
import { createPlaceIndex } from "./catalog/reference-points.js";
import * as fmt from "./catalog/format.js";

// Builds the application without listening, so tests can exercise it
// in-process. `catalog` supplies published listings (demo fixtures or the
// database). `extraRoutes` exists for tests that need a controlled failure
// route mounted before the 404 and error handlers; production never passes it.
// `checkHosted` supplies the hosted profile's schema and fictional-data health
// checks and is required in that profile. `workstationGrants` is the hosted DOC
// address's presenter-authorized workstation grant service (src/hosted/workstation.js).
// `presenterMailbox` is the hosted web address's presenter console over the
// simulated outbox (src/hosted/presenter.js).
export function createApp({ config, logger, checkDatabase, checkHosted, catalog, placeIndex = createPlaceIndex(), participantAuth, participantEnrollment, savedPrograms, inquiryDrafts, applicationDrafts, professionalAuth, professionalEnrollment, staffWorkspaces, providerWorkspaces, workstationGrants, presenterMailbox, approvedDemoWorkstation = false, extraRoutes } = {}) {
  if (!config || !logger || !checkDatabase || !catalog || typeof catalog.now !== "function" || typeof catalog.getProfile !== "function") {
    throw new Error("createApp requires config, logger, checkDatabase and a catalog with a clock (catalog.now) and profile lookup (catalog.getProfile).");
  }
  if (config.isHostedDemo && typeof checkHosted !== "function") {
    throw new Error("The hosted fictional demonstration profile requires its schema and fictional-data health checks (checkHosted).");
  }
  const hostedSurface = config.isHostedDemo ? config.hostedSurface : null;

  const app = express();
  app.set("env", config.nodeEnv);
  app.disable("x-powered-by");
  app.set("views", config.viewsDir);
  app.set("view engine", "ejs");
  if (config.isProduction) app.enable("view cache");
  app.locals.siteName = "SteadRoute";
  app.locals.fmt = fmt;
  app.locals.participantAccess = !!participantAuth && hostedSurface !== "doc";
  // Shown on every page of the hosted profile, including error pages (views/partials/top.ejs).
  app.locals.hostedDemoSurface = hostedSurface;
  app.locals.publicSearch = hostedSurface !== "doc";
  // The local demonstration catalog has no hosted banner, so the same slim line states it (one place, every page),
  // with the fixed simulated date its listing freshness is checked against.
  app.locals.demoBannerText = !hostedSurface && !config.isProduction && catalog.isDemo
    ? `Every program, person, facility and account here is invented. Listing dates are checked as of ${fmt.date(catalog.simulatedDate)}, a fixed simulated date.`
    : null;

  app.use(securityHeaders(config));
  app.use(requestContext(logger));
  if (hostedSurface) {
    // Beside the pages' noindex meta tag: covers every response, assets and health included.
    app.use((req, res, next) => {
      res.setHeader("X-Robots-Tag", "noindex");
      next();
    });
    app.get("/robots.txt", (req, res) => {
      res.type("text/plain").send("User-agent: *\nDisallow: /\n");
    });
  }

  app.use(
    "/assets",
    express.static(config.publicDir, {
      dotfiles: "ignore",
      index: false,
      redirect: false,
      maxAge: config.isProduction ? "1h" : 0,
    }),
  );

  if (hostedSurface === "doc") {
    // The simulated DOC workstation address. Public research, participant, provider, reviewer and administrator routes
    // belong to the web address. Facility staff sign-in and the staff workspaces open only with the hosted composition's
    // DOC rules (professionalAuth.hostedDoc, the staff workspaces and the workstation grants), and then only in the
    // browser holding the presenter-authorized workstation grant (deployment plan H3). Signed-in supervisors invite
    // COIIIs, review their enrollment and authorize verified recovery there (H5); the messages go to the shared
    // simulated outbox and are redeemed on the web address, so the public request, reset and redemption pages are not
    // served here. A COIII issues participant activation and reset codes from the facility queue (H6), only with
    // participant code issuing that verifies the staff session itself; the participant redeems the code on the web
    // address. Anything else passed in is deliberately not mounted.
    app.use(healthRouter({ checkDatabase, checkHosted }));
    const docStaff = !!professionalAuth?.hostedDoc && !!staffWorkspaces && !!workstationGrants;
    if (docStaff) {
      app.get("/", workstationStatus(workstationGrants));
      app.use("/workstation", workstationRouter(workstationGrants, config));
      app.use(["/professional", "/staff"], requireWorkstation(workstationGrants, { sessionCookie: professionalCookiesFor(config, professionalAuth).session }));
      if (participantEnrollment?.issuesFromSession) {
        app.locals.participantAccessConsole = true;
        app.use("/staff/participant-access", participantAccessRouter(professionalAuth, staffWorkspaces, participantEnrollment, config, logger));
      }
      app.use("/staff", staffRouter(professionalAuth, staffWorkspaces, config));
      if (professionalEnrollment) {
        app.locals.professionalEnrollment = true;
        app.locals.publicEnrollment = false;
        app.use("/professional/access", professionalEnrollmentRouter(professionalEnrollment, professionalAuth, config, { publicForms: false, factorRecovery: false }));
      }
      app.use("/professional", professionalRouter(professionalAuth, config, { workspaces: staffWorkspaces }));
    } else {
      app.get("/", (req, res) => res.render("hosted/doc-entry", { pageTitle: "Simulated DOC workstation entry" }));
    }
    app.use(closedAreasRouter());
    if (extraRoutes) extraRoutes(app);
    app.use(notFoundHandler);
    app.use(errorHandler(logger));
    return app;
  }

  // Saved programs need participant sign-in. Without it the pages show no save controls.
  const saved = participantAuth && savedPrograms ? savedPrograms : NO_SAVED_PROGRAMS;
  // Private question drafts need participant sign-in and the database store (never the in-memory demonstration).
  const inquiries = participantAuth && inquiryDrafts ? inquiryDrafts : NO_INQUIRY_DRAFTS;
  // Private application drafts likewise (database store only).
  const applications = participantAuth && applicationDrafts ? applicationDrafts : NO_APPLICATION_DRAFTS;
  app.use(searchRouter({ catalog, placeIndex, saved }));
  app.use(programRouter({ catalog, placeIndex, saved, inquiries, applications }));
  app.use(compareRouter({ catalog, placeIndex, saved }));
  app.use(healthRouter({ checkDatabase, checkHosted: hostedSurface ? checkHosted : undefined }));
  if (participantAuth) app.use("/participant", participantRouter(participantAuth, config, participantEnrollment, saved, inquiries, applications));
  // The hosted web address mounts authenticator sign-in and the provider and reviewer workspaces only with the hosted
  // composition's web rules (professionalAuth.refusesAccounts): DOC-only accounts are refused before any authenticator
  // challenge, and the workspaces refuse password-only sessions. Otherwise /professional stays closed, because a plain
  // authenticator flow would accept a DOC-only account and start authenticator setup. Facility staff routes (/staff,
  // /demo-staff) belong to the DOC address. Enrollment and recovery (/professional/access, H5) open only with the
  // presenter mailbox, which is how their simulated messages are read; every link is redeemed here.
  const hostedEnrollment = hostedSurface === "web" && !!professionalEnrollment && !!presenterMailbox;
  if (hostedSurface === "web" && professionalAuth?.refusesAccounts && !professionalAuth.hostedDoc && !professionalAuth.isDemo) {
    app.use(["/professional", "/provider"], (req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    });
    if (providerWorkspaces) app.use("/provider", providerRouter(professionalAuth, providerWorkspaces, config));
    if (hostedEnrollment) {
      app.locals.professionalEnrollment = true;
      app.use("/professional/access", professionalEnrollmentRouter(professionalEnrollment, professionalAuth, config));
    }
    app.locals.professionalSignIn = true;
    app.use("/professional", professionalRouter(professionalAuth, config, { providerWorkspaces: providerWorkspaces ?? null, enrollment: hostedEnrollment }));
  }
  // The presenter console: hosted web address only, and only with the hosted composition's presenter mailbox.
  if (hostedSurface === "web" && presenterMailbox) app.use("/demo-presenter", presenterRouter(presenterMailbox, config.workstationOrigin));
  // Standard production and the local demonstrations are unchanged; their enrollment, facility and provider workspaces
  // still require a local, non-production demo.
  if (professionalAuth && !hostedSurface && (!professionalAuth.isDemo || (!config.isProduction && config.catalogSource === "demo"))) {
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
    // The landing page offers a professional sign-in link only where this address mounts one.
    app.locals.professionalSignIn = true;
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
