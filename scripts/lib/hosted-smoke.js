// Read-only smoke checks of the two hosted fictional demonstration entries (deployment plan §8 check 10, H7). Each check
// sends GET requests, or one search form post that changes nothing, and inspects statuses, headers and visible text.
// Nothing signs in, authorizes a browser, opens the presenter mailbox, issues a code or writes a record, so running it
// any number of times leaves the rehearsal's data, rate-limit allowances and sessions as they were. It works against
// the local rehearsal (http://127.0.0.1) and, later, two hosted https addresses.
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import * as fixtures from "../../prisma/seed-data.js";
import { pageText } from "./form-client.js";

const SAGUARO = fixtures.ids.facilities.saguaro;
const WEB_BANNER = "Fictional demonstration.";
const DOC_BANNER = "Simulated approved DOC workstation.";
const DOC_REFUSAL = "DOC workstation required";

// One request exactly as written, with any headers (a Host or forwarding header included), following no redirect.
function send(base, path, { method = "GET", headers = {}, body } = {}) {
  const url = new URL(path, base);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers: { ...headers, ...(body && { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) }) }, timeout: 15000 }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, html: text }));
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("Timed out"), { code: "ETIMEDOUT" })));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

class CheckFailed extends Error {}
const expect = (condition, detail) => {
  if (!condition) throw new CheckFailed(detail);
};
const statusOf = async (base, path, headers) => (await send(base, path, { headers })).status;

// Every Set-Cookie line must be host-only, Secure, HttpOnly, SameSite=Strict, Path=/ and __Host- prefixed.
function cookieProblems(lines = []) {
  const problems = [];
  for (const line of lines) {
    const [pair, ...attributes] = line.split(/;\s*/);
    const name = pair.slice(0, pair.indexOf("="));
    const has = (attribute) => attributes.some((a) => a.toLowerCase() === attribute);
    if (!name.startsWith("__Host-")) problems.push(`${name}: no __Host- prefix`);
    if (!has("secure")) problems.push(`${name}: not Secure`);
    if (!has("httponly")) problems.push(`${name}: not HttpOnly`);
    if (!has("samesite=strict")) problems.push(`${name}: not SameSite=Strict`);
    if (!has("path=/")) problems.push(`${name}: path is not /`);
    if (attributes.some((a) => /^domain=/i.test(a))) problems.push(`${name}: has a Domain attribute`);
  }
  return problems;
}

// The checks, in order. Each returns a short description of what it saw, or throws.
export function smokeChecks({ web, doc }) {
  const webHost = new URL(web).host;
  const docHost = new URL(doc).host;
  const health = (base) => async () => {
    const response = await send(base, "/health");
    expect(response.status === 200, `status ${response.status}`);
    const body = JSON.parse(response.html);
    const checks = body.checks ?? {};
    expect(body.status === "ok" && ["database", "schema", "fictionalData"].every((name) => checks[name]?.status === "pass"),
      `checks: ${Object.entries(checks).map(([name, check]) => `${name} ${check.status}`).join(", ")}`);
    return "database, schema and fictional data pass";
  };
  return [
    ["web /health reports the database, schema and fictional-data checks passing", health(web)],
    ["DOC /health reports the database, schema and fictional-data checks passing", health(doc)],
    ["web home page shows the fictional banner, noindex and the security headers", async () => {
      const response = await send(web, "/");
      const h = response.headers;
      expect(response.status === 200, `status ${response.status}`);
      expect(pageText(response.html).includes(WEB_BANNER), "the fictional-demonstration banner is missing");
      expect(h["x-robots-tag"] === "noindex", "X-Robots-Tag is not noindex");
      expect(/default-src 'self'/.test(h["content-security-policy"] ?? "") && /frame-ancestors 'none'/.test(h["content-security-policy"] ?? ""), "the content security policy is missing or weaker");
      expect(/max-age=31536000/.test(h["strict-transport-security"] ?? ""), "HSTS is missing (browsers apply it only over HTTPS)");
      expect(h["x-frame-options"] === "DENY" && h["referrer-policy"] === "no-referrer", "frame or referrer protection is missing");
      expect(/geolocation=\(\)/.test(h["permissions-policy"] ?? ""), "the permissions policy does not block location");
      return "banner, noindex, CSP, HSTS, frame, referrer and permissions headers present";
    }],
    ["DOC entry page shows the simulated-workstation banner and an unauthorized browser", async () => {
      const response = await send(doc, "/");
      const text = pageText(response.html);
      expect(response.status === 200, `status ${response.status}`);
      expect(text.includes(DOC_BANNER), "the simulated-workstation banner is missing");
      expect(text.includes("This browser is not authorized"), "a fresh browser is not told it is unauthorized");
      expect(response.headers["x-robots-tag"] === "noindex" && response.headers["strict-transport-security"], "noindex or HSTS is missing");
      return "banner shown; a fresh browser is not authorized";
    }],
    ["robots.txt disallows everything on both entries", async () => {
      for (const base of [web, doc]) {
        const response = await send(base, "/robots.txt");
        expect(response.status === 200 && /Disallow: \//.test(response.html), `${new URL(base).host} answered ${response.status}`);
      }
      return "Disallow: / on both";
    }],
    ["web search finds Canyon Path and Riverbend within 25 miles of ZIP 86442 (shared fictional catalog)", async () => {
      const response = await send(web, "/search", { method: "POST", body: new URLSearchParams({ place: "86442", radius: "25" }).toString() });
      const text = pageText(response.html);
      expect(response.status === 200, `status ${response.status}`);
      expect(text.includes("Canyon Path Residence") && text.includes("Riverbend Transition House"), "the fictional programs are not listed");
      return "both programs listed";
    }],
    ["sign-in and enrollment pages set only __Host-, Secure, HttpOnly, SameSite=Strict, host-only cookies", async () => {
      const lines = [];
      for (const path of ["/professional/sign-in", `/participant/sign-in/${SAGUARO}`, "/professional/access"]) {
        const response = await send(web, path);
        expect(response.status === 200, `${path} answered ${response.status}`);
        expect(response.headers["cache-control"] === "no-store", `${path} is not no-store`);
        lines.push(...(response.headers["set-cookie"] ?? []));
      }
      expect(lines.length > 0, "no form cookie was set");
      const problems = cookieProblems(lines);
      expect(problems.length === 0, problems.join("; "));
      return `${lines.length} cookie(s) checked`;
    }],
    ["web keeps facility staff and workstation routes closed", async () => {
      for (const [path, expected] of [["/staff/queue", 403], [`/staff/participant-access/${SAGUARO}`, 403], ["/demo-staff", 403], ["/workstation", 404]]) {
        const status = await statusOf(web, path);
        expect(status === expected, `${path} answered ${status}, expected ${expected}`);
      }
      return "staff 403, workstation 404";
    }],
    ["web presenter mailbox shows only the key form without a presenter session", async () => {
      const response = await send(web, "/demo-presenter/mailbox");
      expect(response.status === 401 && response.headers["cache-control"] === "no-store", `status ${response.status}`);
      expect(!/Manual code|demo-presenter\/mailbox\/[0-9a-f-]{36}/.test(response.html), "mailbox content is visible");
      return "401, no-store, no messages";
    }],
    ["DOC refuses staff sign-in and staff pages without this browser's workstation grant", async () => {
      for (const path of ["/professional/sign-in", "/staff/queue", `/staff/participant-access/${SAGUARO}`, "/professional/access/manage"]) {
        const response = await send(doc, path);
        expect(response.status === 403 && pageText(response.html).includes(DOC_REFUSAL), `${path} answered ${response.status}`);
      }
      return `403 "${DOC_REFUSAL}"`;
    }],
    ["DOC keeps public research, participant, provider and presenter routes closed", async () => {
      for (const [path, expected] of [["/search", 404], [`/participant/sign-in/${SAGUARO}`, 403], ["/provider", 403], ["/demo-presenter/mailbox", 404], ["/professional/access/redeem", 403]]) {
        const status = await statusOf(doc, path);
        expect(status === expected, `${path} answered ${status}, expected ${expected}`);
      }
      return "closed";
    }],
    [new URL(doc).protocol === "https:" ? "forwarding headers cannot grant workstation access on either hosted entry" : "spoofed Host and forwarding headers change neither entry's rules", async () => {
      const spoof = (host) => ({ Host: host, "X-Forwarded-Host": host, "X-Forwarded-For": "127.0.0.1", "X-Real-IP": "127.0.0.1", Forwarded: `for=127.0.0.1;host=${host};proto=https`, "X-Forwarded-Proto": "https" });
      // Railway selects the service by Host. Keep the actual TLS destination for each service.
      // Direct local listeners still exercise a changed Host as well as forwarding headers.
      const headers = (base, other) => {
        const values = spoof(other);
        if (new URL(base).protocol === "https:") delete values.Host;
        return values;
      };
      const docAsWeb = await send(doc, "/professional/sign-in", { headers: headers(doc, webHost) });
      expect(docAsWeb.status === 403 && pageText(docAsWeb.html).includes(DOC_REFUSAL), `DOC sign-in answered ${docAsWeb.status}`);
      const webAsDoc = await statusOf(web, "/staff/queue", headers(web, docHost));
      expect(webAsDoc === 403, `web /staff/queue answered ${webAsDoc}`);
      if (new URL(doc).protocol === "https:" && new URL(web).protocol === "https:") {
        const routed = await send(doc, "/professional/sign-in", { headers: spoof(webHost) });
        expect((routed.status === 403 && pageText(routed.html).includes(DOC_REFUSAL)) ||
          (routed.status === 200 && routed.html.includes("<h1>Professional sign-in</h1>") && !routed.html.includes(DOC_BANNER)),
          "Unexpected sign-in page with a changed destination");
        expect(await statusOf(doc, "/staff/queue", spoof(webHost)) === 403 &&
          await statusOf(web, "/staff/queue", spoof(docHost)) === 403, "Changed destination opened the staff queue");
      }
      return "DOC still needs the grant; web staff routes still closed";
    }],
  ];
}

// Runs every check, never stopping at the first failure. Returns [{ name, ok, detail }].
export async function runSmoke(targets) {
  const results = [];
  for (const [name, check] of smokeChecks(targets)) {
    try {
      results.push({ name, ok: true, detail: await check() });
    } catch (error) {
      results.push({ name, ok: false, detail: error instanceof CheckFailed ? error.message : `${error?.name ?? "Error"}${error?.code ? ` (${error.code})` : ""}` });
    }
  }
  return results;
}
