// The switcher command's options and start-up (scripts/switcher.js), kept here so tests can start it with a recorded
// launcher. One Chrome target is selected once: the program and the data folder. The profile list is read from that
// folder, and the switcher window and every workspace launch name the same folder (presenter-switcher.js launchArgs and
// presenterWindowArgs), so a profile chosen from the list is always opened in that same folder.
import path from "node:path";
import { DEFAULT_DATA_DIR } from "./rehearsal-paths.js";
import {
  DEFAULT_SWITCHER_PORT, PRESENTER_PROFILE, SwitcherRefused, chromeUserDataDir, createSwitcherServer, findChrome, launchChrome, presenterWindowArgs, readChromeProfiles, resolveProfile,
} from "./presenter-switcher.js";

export const SWITCHER_USAGE = [
  "Usage: npm run demo:switcher [-- options]",
  "  --data <folder>        the rehearsal folder whose running entries to open (default .rehearsal/main)",
  "  --port <port>          the switcher page's port on 127.0.0.1 (default 3109)",
  "  --chrome <path>        Chrome's program, if it is not installed in the standard place",
  "  --chrome-data <folder> Chrome's user data folder, if it is not the standard one; the switcher reads the profiles",
  "                         there and opens every window in that same folder",
  "  --no-open              don't open the switcher page; just print its address",
  "  --help                 show this help",
].join("\n");

// An unrecognized argument is refused without repeating its text.
export function parseSwitcherArguments(argv) {
  const options = { dataDir: DEFAULT_DATA_DIR, port: DEFAULT_SWITCHER_PORT, chrome: null, chromeData: null, open: true, help: false };
  const value = (i, name) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new SwitcherRefused(`${name} needs a value.`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help") options.help = true;
    else if (arg === "--no-open") options.open = false;
    else if (arg === "--data") options.dataDir = path.resolve(value(i, arg)), i += 1;
    else if (arg === "--chrome") options.chrome = path.resolve(value(i, arg)), i += 1;
    else if (arg === "--chrome-data") options.chromeData = path.resolve(value(i, arg)), i += 1;
    else if (arg === "--port") {
      const text = value(i, arg);
      if (!/^\d{1,5}$/.test(text) || Number(text) > 65535) throw new SwitcherRefused("--port must be a port number from 0 to 65535.");
      options.port = Number(text), i += 1;
    } else throw new SwitcherRefused(`argument ${i + 1} is not recognized (its text is not shown). Run npm run demo:switcher -- --help.`);
  }
  return options;
}

// Starts the switcher page and (unless --no-open) its window. `launch` is (program, args) => Promise<boolean>; the real
// one starts Chrome. Returns { switcher, address, lines } where lines are what the command prints (no credential).
export async function startSwitcher(options, { launch = launchChrome } = {}) {
  const chromePath = findChrome({ override: options.chrome });
  // The selected data folder: the one given with --chrome-data (passed to Chrome on every launch), or the standard one
  // (where Chrome looks by default, so no flag is needed).
  const chromeData = options.chromeData ?? null;
  const profileRoot = chromeData ?? chromeUserDataDir();
  const readProfiles = () => readChromeProfiles(profileRoot);
  const switcher = createSwitcherServer({ dataDir: options.dataDir, chromePath, chromeData, readProfiles, launch });
  const address = await switcher.listen(options.port);
  const lines = [
    "SteadRoute rehearsal workspace switcher (local rehearsal only).",
    `  Switcher page:  ${address}/`,
    `  Rehearsal:      ${options.dataDir}`,
    `  Chrome data:    ${chromeData ?? "Chrome's standard folder"}`,
  ];
  if (!chromePath) lines.push("  Google Chrome was not found. Start the switcher again with -- --chrome <path to chrome.exe>.");
  if (options.open && chromePath) {
    const presenter = resolveProfile(readProfiles(), PRESENTER_PROFILE);
    if (!(await launch(chromePath, presenterWindowArgs(address, presenter.folder ?? null, chromeData)))) lines.push(`  Chrome could not be started. Open ${address}/ yourself.`);
  }
  return { switcher, address, lines };
}
