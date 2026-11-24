// Regression: private storage is validated by where it physically lives,
// so a symbolic link or Windows junction cannot place it inside public/ or
// views/. Links are created in a temporary directory outside the project
// and removed with unlink (which removes the link, never its target).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmdirSync, symlinkSync, unlinkSync, existsSync, lstatSync, rmSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, ConfigError, physicalPath, privateStorageProblem, UnverifiablePathError, PUBLIC_DIR, VIEWS_DIR } from "../src/config.js";

const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

// existsSync follows links and reports false for a dangling one, so link
// cleanup checks the entry itself.
function entryExists(p) {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

describe("private storage physical path", () => {
  let base;
  const links = [];

  function link(name, target) {
    const linkPath = path.join(base, name);
    symlinkSync(target, linkPath, LINK_TYPE);
    links.push(linkPath);
    return linkPath;
  }

  function rejection(dir) {
    try {
      loadConfig({ PRIVATE_STORAGE_DIR: dir });
    } catch (error) {
      assert.ok(error instanceof ConfigError);
      return error.problems.join(" ");
    }
    return null;
  }

  before(() => {
    base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "steadroute-storage-")));
  });

  after(() => {
    for (const linkPath of links) {
      if (entryExists(linkPath)) unlinkSync(linkPath);
    }
    // Only remove the temporary directory once every link is gone, so the
    // recursive removal can never reach a link target inside the project.
    if (links.every((linkPath) => !entryExists(linkPath))) rmSync(base, { recursive: true, force: true });
  });

  it("rejects a link outside the project that points into public/", () => {
    const toPublicCss = link("to-public-css", path.join(PUBLIC_DIR, "css"));
    assert.match(rejection(toPublicCss), /outside the public assets directory/);
  });

  it("rejects a not-yet-created directory beneath such a link", () => {
    const toPublic = link("to-public", PUBLIC_DIR);
    const future = path.join(toPublic, "uploads", "2026");
    assert.ok(!existsSync(future));
    assert.match(rejection(future), /outside the public assets directory/);
  });

  it("rejects a link that points into views/", () => {
    const toViews = link("to-views", VIEWS_DIR);
    assert.match(rejection(path.join(toViews, "files")), /outside the views directory/);
  });

  it("accepts a link to a safe location and stores the physical path", () => {
    const safeTarget = path.join(base, "real-storage");
    mkdirSync(safeTarget);
    const toSafe = link("to-safe", safeTarget);
    const config = loadConfig({ PRIVATE_STORAGE_DIR: toSafe });
    assert.equal(config.privateStorageDir, safeTarget, "later storage code uses the validated physical location");
    assert.equal(privateStorageProblem(config.privateStorageDir), null);
  });

  it("accepts a genuinely missing descendant by resolving its nearest existing ancestor", () => {
    const missing = path.join(base, "not", "created", "yet");
    assert.equal(physicalPath(missing), missing);
    assert.equal(loadConfig({ PRIVATE_STORAGE_DIR: missing }).privateStorageDir, missing);
  });

  it("refuses a dangling link instead of falling back to its lexical path", () => {
    const vanished = path.join(base, "vanished-target");
    mkdirSync(vanished);
    const dangling = link("dangling", vanished);
    rmdirSync(vanished);
    assert.ok(!existsSync(dangling) && entryExists(dangling), "the link exists but its target does not");
    assert.throws(() => physicalPath(dangling), UnverifiablePathError);
    assert.throws(() => physicalPath(path.join(dangling, "uploads")), UnverifiablePathError, "a child beneath it is not a missing descendant");
    assert.match(rejection(dangling), /could not be verified/);
    assert.match(rejection(path.join(dangling, "uploads")), /could not be verified/);
  });

  it("refuses a path whose existing ancestor is a file", () => {
    const file = path.join(base, "not-a-directory.txt");
    writeFileSync(file, "fictional test file");
    assert.throws(() => physicalPath(path.join(file, "child")), UnverifiablePathError);
    assert.match(rejection(path.join(file, "child")), /could not be verified/);
    assert.match(rejection(file), /must be a directory/);
  });
});
