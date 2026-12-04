import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const encodedHash = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
// Give missing accounts the same password verification workload.
const dummyHash = [randomBytes(16).toString("hex"), randomBytes(32).toString("hex")];

export function validParticipantPassword(password) {
  if (typeof password !== "string" || password.length > 128) return false;
  const length = [...password].length;
  return length >= 8 && length <= 64;
}

export function validProfessionalPassword(password) {
  return validParticipantPassword(password) && [...password].length >= 12;
}

export async function hashParticipantPassword(password) {
  if (!validParticipantPassword(password)) throw new Error("Invalid participant password length.");
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, scryptOptions);
  return `scrypt-v1$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyParticipantPassword(password, storedHash) {
  const match = encodedHash.exec(storedHash ?? "");
  const [salt, key] = match ? match.slice(1) : dummyHash;
  const candidate = await derive(password, Buffer.from(salt, "hex"), 32, scryptOptions);
  return timingSafeEqual(candidate, Buffer.from(key, "hex")) && match !== null;
}

export const newToken = () => randomBytes(32).toString("base64url");
export const tokenDigest = (value) => createHash("sha256").update(value).digest("hex");
export const isToken = (value) => typeof value === "string" && tokenPattern.test(value);

export function sameSecret(value, expected) {
  return typeof value === "string" && value.length === expected.length &&
    timingSafeEqual(Buffer.from(tokenDigest(value), "hex"), Buffer.from(tokenDigest(expected), "hex"));
}
