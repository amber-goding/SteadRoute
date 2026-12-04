import { safeErrorFields } from "../log-safety.js";

export function notFoundHandler(req, res) {
  res.status(404).render("errors/not-found", { pageTitle: "Page not found" });
}

const CLIENT_ERROR_COPY = {
  heading: "We couldn't complete that request",
  message: "Check the address and try again, or go back to the home page.",
};

const SERVER_ERROR_COPY = {
  heading: "Something went wrong",
  message: "SteadRoute ran into a problem and couldn't show this page. Try again in a moment.",
};

// Never sends error messages or stack traces to the browser, and never logs
// error messages: logs get the error name, code and call-site frames plus a
// reference that the page shows, so a report can be matched to the log.
export function errorHandler(logger) {
  // Express identifies error middleware by its four parameters.
  return (error, req, res, next) => {
    const reference = res.locals.requestId;

    if (res.headersSent) {
      // Do not hand off to Express's default handler: it logs the whole error
      // object, message included. A partly sent response cannot be repaired,
      // so log safely and close the connection.
      logger.error("Request failed after the response started", {
        requestId: reference,
        method: req.method,
        path: req.path,
        ...safeErrorFields(error),
      });
      res.destroy();
      return;
    }

    const requested = Number(error?.status ?? error?.statusCode);
    const status = Number.isInteger(requested) && requested >= 400 && requested < 500 ? requested : 500;

    if (status >= 500) {
      logger.error("Unhandled request error", {
        requestId: reference,
        method: req.method,
        path: req.path,
        ...safeErrorFields(error),
      });
    } else {
      logger.warn("Client request error", { requestId: reference, method: req.method, path: req.path, status });
    }

    const copy = status >= 500 ? SERVER_ERROR_COPY : CLIENT_ERROR_COPY;
    res.status(status);
    res.set("Cache-Control", "no-store");
    res.render(
      "errors/error",
      { pageTitle: copy.heading, ...copy, reference: status >= 500 ? reference : null },
      (renderError, html) => {
        if (renderError) {
          logger.error("Error page failed to render", { requestId: reference, ...safeErrorFields(renderError) });
          res.type("text/plain").send(`${copy.heading}.`);
          return;
        }
        res.send(html);
      },
    );
  };
}
