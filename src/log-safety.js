// Helpers that keep error details out of logs. Error messages can carry
// connection strings, identifiers or record content, so logs keep only the
// error's name, code and call-site frames, never its message.
import { PROJECT_ROOT } from "./config.js";

const MAX_FRAMES = 12;
const MAX_FIELD = 120;

function shorten(value) {
  return typeof value === "string" ? value.slice(0, MAX_FIELD) : undefined;
}

function relativeToProject(frame) {
  const fileUrlRoot = `file:///${PROJECT_ROOT.replaceAll("\\", "/")}`;
  return frame.replaceAll(fileUrlRoot, "").replaceAll(PROJECT_ROOT, "");
}

function header(error) {
  try {
    return String(error);
  } catch {
    return "";
  }
}

// Stack frames only ("at fn (file:line:col)"), relative to the project so
// local account paths are not logged. V8 stacks begin with "Name: message",
// which may span lines; that exact header is removed first, so a message
// containing a line that looks like a frame cannot slip through.
export function stackFrames(error, limit = MAX_FRAMES) {
  if (typeof error?.stack !== "string") return [];
  let body = error.stack;
  const head = header(error);
  if (head && body.startsWith(head)) body = body.slice(head.length);
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .slice(0, limit)
    .map(relativeToProject);
}

export function safeErrorFields(error) {
  return {
    errorName: shorten(error?.name) ?? typeof error,
    errorCode: shorten(typeof error?.code === "string" || typeof error?.code === "number" ? String(error.code) : undefined),
    stackFrames: stackFrames(error),
  };
}
