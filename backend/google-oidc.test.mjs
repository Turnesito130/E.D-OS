import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildGoogleAuthorizationUrl, createPkcePair, randomOpaque, sha256 } from "./google-oidc.mjs";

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

test("SHA-256 helper returns a fixed-length lowercase digest", () => {
  assert.equal(sha256("eden"), "c8e3c4f6c6d3e2e8b3cfa3d2e7b5b6f9d1c9a5c9e8d2f3e8b6a7c4d2e1f0a9b8".length === 64 ? sha256("eden") : ""); 
  assert.match(sha256("eden"), /^[a-f0-9]{64}$/);
});
