import { isToken, tokenDigest } from "./secrets.js";

export function readCookie(req, name) {
  const values = (req.headers.cookie ?? "").split(";").map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  const token = values.length === 1 ? values[0].slice(name.length + 1) : null;
  return isToken(token) ? token : null;
}

export const actionToken = (action, token) => tokenDigest(`${action}:${token}`);

export function isLocalBrowser(req) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) &&
    ["127.0.0.1", "localhost", "::1", "[::1]"].includes(req.hostname);
}
