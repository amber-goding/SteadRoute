import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { validParticipantPassword } from "./secrets.js";

// Sorted, 16-byte SHA-256 prefixes of public SecLists entries.
// See common-passwords.LICENSE.txt and the README for source and coverage.
const width = 16;
const blocklist = readFileSync(new URL("common-passwords.bin", import.meta.url));
if (blocklist.length < 9000 * width || blocklist.length % width !== 0) {
  throw new Error("Participant password blocklist is incomplete.");
}

function normalize(value) {
  return value.normalize("NFKC").trim().toLowerCase();
}

function blocked(value) {
  const digest = createHash("sha256").update(value).digest().subarray(0, width);
  let low = 0;
  let high = blocklist.length / width - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const order = digest.compare(blocklist.subarray(middle * width, (middle + 1) * width));
    if (order === 0) return true;
    if (order < 0) high = middle - 1;
    else low = middle + 1;
  }
  return false;
}

export function isCommonPassword(password) {
  const candidate = normalize(password);
  return !candidate || /^(?:password|steadroute)\d{0,4}$/.test(candidate) || blocked(candidate);
}

export function participantPasswordProblem(password, confirmation, docNumber) {
  if (!validParticipantPassword(password)) return "Use a password with 8 to 64 characters. Spaces are allowed.";
  if (password !== confirmation) return "Enter the same password in both fields.";
  const candidate = normalize(password);
  if (candidate === normalize(docNumber) || isCommonPassword(password)) {
    return "Choose a less common password. A passphrase of several words is one option.";
  }
  return null;
}
