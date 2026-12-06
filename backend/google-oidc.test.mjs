import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildGoogleAuthorizationUrl, createPkcePair, randomOpaque, sha256, verifyGoogleIdToken } from "./google-oidc.mjs";

test("Google authorization URL requests OIDC identity and PKCE S256", () => {
  const url = new URL(buildGoogleAuthorizationUrl({
    clientId: "test-client.apps.googleusercontent.com",
    redirectUri: "https://api.example.test/v1/auth/google/callback",
    state: "state-value",
    nonce: "nonce-value",
    codeChallenge: "challenge-value"
  }));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("scope"), "openid email profile");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("state"), "state-value");
  assert.equal(url.searchParams.get("nonce"), "nonce-value");
});

test("OAuth state and nonce helpers produce high-entropy URL-safe values", () => {
  const a = randomOpaque();
  const b = randomOpaque();
  assert.match(a, /^[A-Za-z0-9_-]{40,}$/);
  assert.notEqual(a, b);
});

test("PKCE pair binds a random verifier to an S256 challenge", () => {
  const pair = createPkcePair();
  assert.match(pair.verifier, /^[A-Za-z0-9_-]{60,}$/);
  assert.equal(pair.challenge, createHash("sha256").update(pair.verifier).digest("base64url"));
});

test("SHA-256 helper returns a stable known lowercase digest", () => {
  assert.equal(sha256("eden"), "e24ef8f938288781086e27a9433a4d0472a1dbaac31cfe54be2c3525fa30cb2e");
  assert.match(sha256("eden"), /^[a-f0-9]{64}$/);
});

test("Google ID token validator rejects oversized tokens before parsing or network access", async () => {
  await assert.rejects(
    verifyGoogleIdToken("x".repeat(12001), { clientId: "test-client", expectedNonce: "nonce" }),
    /ID token no válido/
  );
});

test("Google ID token validator rejects non-RS256 algorithms before fetching signing keys", async () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = [
    encode({ alg: "HS256", kid: "untrusted-key" }),
    encode({ nonce: "nonce", aud: "test-client" }),
    "signature"
  ].join(".");
  await assert.rejects(
    verifyGoogleIdToken(token, { clientId: "test-client", expectedNonce: "nonce" }),
    /Algoritmo de ID token no permitido/
  );
});

test("Google ID token validator rejects tokens without exactly three segments", async () => {
  await assert.rejects(
    verifyGoogleIdToken("not-a-jwt", { clientId: "test-client", expectedNonce: "nonce" }),
    /ID token mal formado/
  );
});
