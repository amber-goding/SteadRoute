// The presenter's workspace switcher for the LOCAL rehearsal only (docs/LOCAL_REHEARSAL.md). A small page on
// 127.0.0.1 with one button per workspace. Each button asks this process to open the workspace's address in the
// presenter's existing Chrome profile for it (`chrome --profile-directory=<that profile's folder> <address>`), so each
// person keeps their own cookies: an active session is simply reused, and an ended one shows the application's own
// sign-in page. Nothing here signs anyone in.
//
// Boundaries:
//   - It is not part of the application: the web and DOC entries, their authentication and role rules are unchanged.
//     The DOC button opens the DOC entry like any other browser; only the approved workstation grant opens it.
//   - It reads two things only: the running rehearsal's addresses (runtime.json in the rehearsal folder, which holds no
//     secret), and the NAMES of Chrome's profiles (Chrome's "Local State" file, read-only). It never reads the
//     rehearsal's private folder, any credential, cookie or session, and stores and logs nothing.
//   - It listens on 127.0.0.1 only. The page sets no cookie (cookies on 127.0.0.1 are shared by every port in a
//     profile). A button works only with this run's random page token, from this page's own address (Host, Origin and
//     Sec-Fetch-Site are checked), so another web page can't make it open windows.
//   - It never creates, changes or deletes a Chrome profile. A missing or ambiguous profile name is reported.
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { ids } from "../../prisma/seed-data.js";
import { rehearsalPaths } from "./rehearsal-paths.js";

// The rehearsal's marker kind (scripts/lib/rehearsal.js MARKER_KIND; a test keeps them equal). Not imported from there,
// so the switcher never loads the rehearsal's database engine.
export const REHEARSAL_KIND = "steadroute-local-rehearsal";
const SAGUARO_ID = ids.facilities.saguaro;

export const DEFAULT_SWITCHER_PORT = 3109;
// The optional Chrome profile the switcher page itself opens in (any profile works; this keeps it apart from the four).
export const PRESENTER_PROFILE = "SR Presenter";

// The four workspaces, each in the Chrome profile docs/LOCAL_REHEARSAL.md has the presenter create, and the address
// that reuses an active session there or otherwise shows the application's normal sign-in:
//   participant  /participant: the workspace, or (signed out) the hosted participant access page;
//   provider     /provider: the program workspace, or the professional sign-in;
//   doc          /professional on the DOC entry: the facility queue, the DOC sign-in in the authorized browser, or the
//                application's "DOC workstation required" refusal in any browser without the grant;
//   reviewer     /provider/reviews: publication review, or the professional sign-in.
// The hosted participant access page sends a signed-out participant to their facility's own sign-in link, so the
// Participant button has a second, smaller action that opens Saguaro's sign-in page in the same profile.
export const DESTINATIONS = Object.freeze([
  Object.freeze({ key: "participant", label: "Participant", profile: "SR Participant", entry: "web", path: "/participant" }),
  Object.freeze({ key: "provider", label: "Provider", profile: "SR Canyon Path editor", entry: "web", path: "/provider" }),
  Object.freeze({ key: "doc", label: "DOC workstation", profile: "SR DOC workstation", entry: "doc", path: "/professional" }),
  Object.freeze({ key: "reviewer", label: "Publication reviewer", profile: "SR SteadRoute reviewer", entry: "web", path: "/provider/reviews" }),
]);
export const SECONDARY = Object.freeze([
  Object.freeze({ key: "participant-sign-in", label: "Participant sign-in (Saguaro)", profile: "SR Participant", entry: "web", path: `/participant/sign-in/${SAGUARO_ID}` }),
]);
const ACTIONS = new Map([...DESTINATIONS, ...SECONDARY].map((d) => [d.key, d]));
export const actionFor = (key) => ACTIONS.get(key) ?? null;

export class SwitcherRefused extends Error {}

// ---- Chrome ---------------------------------------------------------------------------------------------------

// Chrome's own user data folder (where "Local State" lists the profiles), per platform.
export function chromeUserDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === "win32") return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Google", "Chrome", "User Data") : null;
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Google", "Chrome");
  return path.join(home, ".config", "google-chrome");
}

// The Chrome program: the given path, or the first standard installation found.
export function findChrome({ override = null, platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (override) return exists(override) ? override : null;
  const candidates = platform === "win32"
    ? [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean).map((root) => path.join(root, "Google", "Chrome", "Application", "chrome.exe"))
    : platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];
  return candidates.find((file) => exists(file)) ?? null;
}

// The profiles Chrome lists, by display name: { profiles: Map<name, folder[]> } or { problem }. Only each profile's
// folder and display name are read from "Local State"; nothing else in it is kept.
export function readChromeProfiles(userDataDir) {
  if (!userDataDir) return { problem: "Chrome's user data folder could not be located on this computer." };
  const file = path.join(userDataDir, "Local State");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { problem: error?.code === "ENOENT" ? "Chrome's profile list was not found. Is Google Chrome installed and opened at least once?" : "Chrome's profile list could not be read." };
  }
  const cache = parsed?.profile?.info_cache;
  if (!cache || typeof cache !== "object") return { problem: "Chrome's profile list could not be read." };
  const profiles = new Map();
  for (const [folder, info] of Object.entries(cache)) {
    const name = typeof info?.name === "string" ? info.name.trim() : "";
    // Profile folders are plain names such as "Default" or "Profile 3"; anything else is ignored.
    if (!name || !/^[A-Za-z0-9 _-]{1,64}$/.test(folder)) continue;
    profiles.set(name, [...(profiles.get(name) ?? []), folder]);
  }
  return { profiles };
}

// The folder of the one profile with this exact display name, or a problem the presenter can act on.
export function resolveProfile(list, name) {
  if (list.problem) return { problem: list.problem };
  const folders = list.profiles.get(name) ?? [];
  if (folders.length === 1) return { folder: folders[0] };
  if (!folders.length) return { problem: `No Chrome profile is named "${name}". Create it once in Chrome (profile menu, Add), with exactly this name.` };
  return { problem: `More than one Chrome profile is named "${name}". Rename the extra one so each name is used once.` };
}

// The command-line arguments that open one address in one existing profile of the SELECTED Chrome data folder, and nothing
// else: no flags that change security, cookies or sign-in. `chromeData` is the folder the presenter chose with
// --chrome-data, or null for Chrome's standard folder. The profile list is read from that same folder, so a chosen folder
// is passed to Chrome too: a profile folder name such as "Profile 3" only means something inside its own data folder.
// The standard folder is left implicit, which is exactly where Chrome looks without the flag.
const dataArgs = (chromeData) => (chromeData ? [`--user-data-dir=${chromeData}`] : []);
export const launchArgs = (folder, url, chromeData = null) => [...dataArgs(chromeData), `--profile-directory=${folder}`, url];
// The switcher's own small window: in the "SR Presenter" profile of the same data folder if it has one (otherwise
// Chrome's last-used profile there), as an app window.
export const presenterWindowArgs = (address, presenterFolder = null, chromeData = null) =>
  [...dataArgs(chromeData), ...(presenterFolder ? [`--profile-directory=${presenterFolder}`] : []), `--app=${address}/`];

// Starts Chrome detached and reports whether it started (it hands the address to an already running Chrome, which
// opens it in that profile's window).
export function launchChrome(chromePath, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(chromePath, args, { detached: true, stdio: "ignore", windowsHide: false });
    } catch {
      resolve(false);
      return;
    }
    child.once("error", () => resolve(false));
    child.once("spawn", () => { child.unref(); resolve(true); });
  });
}

// ---- The running rehearsal ------------------------------------------------------------------------------------

const LOOPBACK = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/;
const alive = (pid) => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
};

// The running rehearsal's two loopback addresses from its runtime.json, or { problem }. A missing file, a stopped
// process or any address that is not http://127.0.0.1:<port> is refused, so the buttons never open anything else.
export function readRehearsalAddresses(dataDir, { isAlive = alive } = {}) {
  const file = rehearsalPaths(dataDir).runtime;
  let runtime;
  try {
    runtime = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { problem: error?.code === "ENOENT" ? "The rehearsal is not running. Start it with npm run demo:rehearse and wait for Ready." : "The rehearsal's address file could not be read." };
  }
  if (runtime?.kind !== REHEARSAL_KIND) return { problem: "The rehearsal's address file is not a SteadRoute rehearsal's." };
  if (!isAlive(runtime.pid)) return { problem: "The rehearsal is not running (its address file is left from an earlier run). Start it with npm run demo:rehearse." };
  for (const entry of ["web", "doc"]) {
    const match = LOOPBACK.exec(runtime[entry] ?? "");
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) return { problem: "The rehearsal's addresses are not loopback addresses, so nothing is opened." };
  }
  return { web: runtime.web, doc: runtime.doc };
}

export const destinationUrl = (addresses, action) => `${addresses[action.entry]}${action.path}`;

// ---- The page -------------------------------------------------------------------------------------------------

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function page({ token, addresses, profiles, chromeProblem, message }) {
  const rows = (actions, secondary = false) => actions.map((action) => {
    const profile = resolveProfile(profiles, action.profile);
    const blocked = addresses.problem || chromeProblem || profile.problem;
    const where = addresses.problem ? "" : destinationUrl(addresses, action);
    return `
    <li class="${secondary ? "secondary" : "destination"}">
      <form method="post" action="/open/${action.key}">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <button type="submit"${blocked ? " disabled" : ""} aria-describedby="${action.key}-about">${escapeHtml(action.label)}</button>
      </form>
      <p id="${action.key}-about">Chrome profile <strong>${escapeHtml(action.profile)}</strong>${where ? ` · ${escapeHtml(where)}` : ""}${profile.problem ? `<br><span class="problem">${escapeHtml(profile.problem)}</span>` : ""}</p>
    </li>`;
  }).join("");
  const status = message
    ? `<p class="${message.ok ? "status" : "status status--problem"}" role="status" tabindex="-1" autofocus>${escapeHtml(message.text)}</p>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rehearsal workspace switcher</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; padding: 1.25rem; color: #1f2328; background: #f6f6f4; }
  main { max-width: 34rem; margin: 0 auto; }
  h1 { font-size: 1.4rem; margin: 0 0 .25rem; }
  ul { list-style: none; padding: 0; margin: 1rem 0; display: grid; gap: .75rem; }
  li.destination button { width: 100%; min-height: 3.5rem; font-size: 1.15rem; }
  li.secondary button { min-height: 2.75rem; font-size: 1rem; }
  button { font: inherit; font-weight: 600; border: 2px solid #1f2328; border-radius: 6px; background: #fff; color: #1f2328; cursor: pointer; padding: .5rem 1rem; }
  button:focus-visible { outline: 3px solid #0b5cad; outline-offset: 2px; }
  button[disabled] { opacity: .55; cursor: not-allowed; }
  li p { margin: .3rem 0 0; font-size: .9rem; overflow-wrap: anywhere; }
  .problem, .status--problem { color: #9a1c1c; }
  .status { border-left: 4px solid #0b5cad; background: #fff; padding: .5rem .75rem; }
  .note { font-size: .9rem; }
</style>
</head>
<body>
<main>
  <h1>Rehearsal workspace switcher</h1>
  <p class="note">Local rehearsal only. Each button opens its workspace in that person's own Chrome profile, where an active sign-in is reused and an ended one shows the normal sign-in. The switcher stores and shows no credentials; the DOC workstation opens only in the browser with the approved workstation grant.</p>
  ${status}
  ${addresses.problem ? `<p class="status status--problem">${escapeHtml(addresses.problem)}</p>` : ""}
  ${chromeProblem ? `<p class="status status--problem">${escapeHtml(chromeProblem)}</p>` : ""}
  <h2 class="note">Workspaces</h2>
  <ul>${rows(DESTINATIONS)}</ul>
  <h2 class="note">If the participant is signed out</h2>
  <ul>${rows(SECONDARY, true)}</ul>
  <p class="note">Reload this page after starting or restarting the rehearsal.</p>
</main>
</body>
</html>`;
}

const HEADERS = Object.freeze({
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  // same-origin, not no-referrer: with no-referrer Chrome sends "Origin: null" on the page's own form posts, which the
  // origin check below must refuse. Nothing is sent to any other site either way.
  "Referrer-Policy": "same-origin",
});

// Compares the page token as bytes: a value of the same text length but different byte length (non-ASCII characters) is
// simply unequal, never an exception.
function sameToken(given, expected) {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
// The request target's path, or null for anything but an origin-form target ("/path" with an optional query). Absolute,
// authority and asterisk forms, and malformed targets, are refused rather than parsed.
function targetPath(target) {
  if (typeof target !== "string" || !/^\/[\x21-\x7e]*$/.test(target) || target.startsWith("//")) return null;
  return target.split("?")[0];
}
const MAX_BODY = 512;

// The switcher's HTTP server. Everything it depends on is passed in, so tests can substitute Chrome and its profile list.
//   dataDir        the rehearsal folder whose runtime.json names the running entries
//   chromePath     Chrome's program, or null when it was not found
//   chromeData     the Chrome data folder chosen with --chrome-data, or null for the standard one; profiles are read from
//                  it (readProfiles) and every launch names it (launchArgs)
//   readProfiles   () => readChromeProfiles(...) result, read at each request
//   launch         (chromePath, args) => Promise<boolean>
// A request the switcher can't use, however malformed, gets a refusal and the switcher keeps running.
export function createSwitcherServer({ dataDir, chromePath, chromeData = null, readProfiles, launch = launchChrome, readAddresses = () => readRehearsalAddresses(dataDir) }) {
  const token = randomBytes(24).toString("base64url");
  let origin = null;
  const chromeProblem = chromePath ? null : "Google Chrome was not found. Start the switcher with --chrome <path to chrome.exe>.";
  const render = (res, status, message = null) => {
    res.writeHead(status, HEADERS);
    res.end(page({ token, addresses: readAddresses(), profiles: readProfiles(), chromeProblem, message }));
  };
  const refuse = (res, status, text) => {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(status, { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
    res.end(text);
  };
  const host = () => `127.0.0.1:${server.address().port}`;

  async function handle(req, res) {
    // Only this page's own address: a request for any other host name (for example through DNS rebinding) is refused.
    if (req.headers.host !== host()) return refuse(res, 403, "Open the switcher at its own address.");
    const pathname = targetPath(req.url);
    if (pathname === null) return refuse(res, 400, "This request can't be used.");
    if (req.method === "GET" && pathname === "/") return render(res, 200);
    const match = /^\/open\/([a-z-]{1,40})$/.exec(pathname);
    if (req.method !== "POST" || !match) return refuse(res, 404, "Not found.");
    const fetchSite = req.headers["sec-fetch-site"];
    if ((req.headers.origin && req.headers.origin !== origin) || (fetchSite && fetchSite !== "same-origin")) return refuse(res, 403, "Use the switcher page's own buttons.");
    // The form holds one short token: anything longer is refused, without reading more than a little of it.
    const body = await new Promise((resolve) => {
      let text = "";
      let size = 0;
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size <= MAX_BODY) text += chunk.toString("latin1");
        else if (size > 64 * MAX_BODY) req.destroy();
      });
      req.on("end", () => resolve(size <= MAX_BODY ? text : null));
      req.on("close", () => resolve(null));
    });
    if (body === null) return refuse(res, 413, "This request is too large to be a switcher button.");
    // Decoded leniently by URLSearchParams (malformed escapes become replacement characters), so it never throws.
    if (!sameToken(new URLSearchParams(Buffer.from(body, "latin1").toString("utf8")).get("token"), token)) return refuse(res, 403, "This switcher page is out of date. Reload it and try again.");
    const action = actionFor(match[1]);
    if (!action) return refuse(res, 404, "Not found.");
    const addresses = readAddresses();
    if (addresses.problem) return render(res, 409, { ok: false, text: `${action.label} was not opened. ${addresses.problem}` });
    if (!chromePath) return render(res, 409, { ok: false, text: `${action.label} was not opened. ${chromeProblem}` });
    const profile = resolveProfile(readProfiles(), action.profile);
    if (profile.problem) return render(res, 409, { ok: false, text: `${action.label} was not opened. ${profile.problem}` });
    const started = await launch(chromePath, launchArgs(profile.folder, destinationUrl(addresses, action), chromeData));
    if (!started) return render(res, 502, { ok: false, text: `${action.label} was not opened: Chrome could not be started.` });
    return render(res, 200, { ok: true, text: `Opened ${action.label} in the Chrome profile "${action.profile}". Switch to that window.` });
  }

  const server = createServer((req, res) => {
    // A broken connection or an unexpected failure ends only this request: the switcher keeps running.
    req.on("error", () => {});
    res.on("error", () => {});
    handle(req, res).catch(() => refuse(res, 400, "This request can't be used."));
  });
  // A request Node itself can't parse gets a plain 400 and its connection is closed; nothing reaches the handler.
  server.on("clientError", (error, socket) => {
    if (socket.writable && !socket.destroyed) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    else socket.destroy();
  });

  return {
    server,
    // Listens on 127.0.0.1 only; returns the page's address.
    async listen(port = DEFAULT_SWITCHER_PORT) {
      await new Promise((resolve, reject) => {
        server.once("error", (error) => reject(error.code === "EADDRINUSE" ? new SwitcherRefused(`Port ${port} is already in use. Stop the other program or add -- --port <another port>.`) : error));
        server.listen(port, "127.0.0.1", resolve);
      });
      origin = `http://127.0.0.1:${server.address().port}`;
      return origin;
    },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
