import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

export function validEmail(value) {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function tokenDigest(token) {
  return createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  if (typeof password !== "string" || password.length < 12 || password.length > 200) {
    throw new TypeError("Password must contain between 12 and 200 characters");
  }
  if (typeof salt !== "string" || !/^[a-f0-9]{32}$/i.test(salt)) {
    throw new TypeError("Password salt must be 16 bytes encoded as hexadecimal");
  }
  const derived = await scrypt(password, salt, 64);
  return `scrypt:${salt}:${Buffer.from(derived).toString("hex")}`;
}

export async function verifyPassword(password, stored) {
  if (typeof password !== "string" || password.length < 1 || password.length > 200 ||
      typeof stored !== "string" || stored.length > 180) return false;
  const [scheme, salt, expectedHex] = stored.split(":");
  if (scheme !== "scrypt" || !/^[a-f0-9]{32}$/i.test(salt || "") || !/^[a-f0-9]{128}$/i.test(expectedHex || "")) return false;
  const actual = Buffer.from(await scrypt(password, salt, 64));
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}


/*
 * A fixed dummy hash lets login perform the same expensive scrypt verification
 * when an email is unknown or its stored hash is malformed. This reduces the
 * timing signal that could otherwise help enumerate registered accounts.
 * It is not a usable account credential and is never returned or persisted.
 */
const DUMMY_LOGIN_HASH = await hashPassword(
  "eden-dummy-login-password-not-a-user-secret",
  "00000000000000000000000000000000"
);

export async function verifyLoginPassword(password, storedHash) {
  const hasValidStoredHash = typeof storedHash === "string" &&
    /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/i.test(storedHash);
  const candidateHash = hasValidStoredHash ? storedHash : DUMMY_LOGIN_HASH;
  const matches = await verifyPassword(password, candidateHash);
  return hasValidStoredHash && matches;
}
