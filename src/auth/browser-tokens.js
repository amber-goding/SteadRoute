import { isToken, tokenDigest } from "./secrets.js";

export function readCookie(req, name) {
  const values = (req.headers.cookie ?? "").split(";").map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  const token = values.length === 1 ? values[0].slice(name.length + 1) : null;
  return isToken(token) ? token : null;
}

export const actionToken = (action, token) => tokenDigest(`${action}:${token}`);
