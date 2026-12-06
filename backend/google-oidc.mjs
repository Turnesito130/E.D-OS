import {
  createHash, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature
} from "node:crypto";

const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

export const sha256 = value => createHash("sha256").update(value).digest("hex");
export const randomOpaque = (bytes = 32) => randomBytes(bytes).toString("base64url");
export function createPkcePair() {
  const verifier = randomOpaque(48);
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

function safeEqualText(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function buildGoogleAuthorizationUrl({ clientId, redirectUri, state, nonce, codeChallenge }) {
  if (!clientId || !redirectUri || !state || !nonce || !codeChallenge) {
    throw new Error("Falta configuración OIDC de Google.");
  }
  const url = new URL(GOOGLE_AUTH_URL);
  for (const [key, value] of Object.entries({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account"
  })) url.searchParams.set(key, value);
  return url.toString();
}

export async function exchangeGoogleAuthorizationCode({ code, clientId, clientSecret, redirectUri, codeVerifier }) {
  if (!code || !clientId || !clientSecret || !redirectUri || !codeVerifier) {
    throw new Error("Intercambio OIDC incompleto.");
  }
  const body = new URLSearchParams({
    code, client_id: clientId, client_secret: clientSecret,
    redirect_uri: redirectUri, grant_type: "authorization_code",
    code_verifier: codeVerifier
  });
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Google no pudo completar la autenticación.");
  const tokens = await response.json();
  if (typeof tokens.id_token !== "string") throw new Error("Google no devolvió un ID token.");
  return tokens;
}

let jwksCache = { expiresAt: 0, keys: [] };
async function googleJwks() {
  if (jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const response = await fetch(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("No se pudieron obtener las claves públicas de Google.");
  const data = await response.json();
  if (!Array.isArray(data.keys)) throw new Error("Formato JWKS de Google no válido.");
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAge = Number(cacheControl.match(/max-age=(\d+)/)?.[1] || 300);
  jwksCache = { keys: data.keys, expiresAt: Date.now() + Math.min(maxAge, 3600) * 1000 };
  return jwksCache.keys;
}

export async function verifyGoogleIdToken(idToken, { clientId, expectedNonce, expectedNonceHash, now = Date.now() }) {
  if (typeof idToken !== "string" || idToken.length > 12000) throw new Error("ID token no válido.");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("ID token mal formado.");
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("Algoritmo de ID token no permitido.");
  const key = (await googleJwks()).find(item => item.kid === header.kid && item.kty === "RSA" && item.use === "sig");
  if (!key) throw new Error("Clave de firma de Google desconocida.");
  const publicKey = createPublicKey({ key, format: "jwk" });
  const validSignature = verifySignature(
    "RSA-SHA256",
    Buffer.from(parts[0] + "." + parts[1]),
    publicKey,
    Buffer.from(parts[2], "base64url")
  );
  if (!validSignature) throw new Error("Firma del ID token incorrecta.");
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const nowSeconds = Math.floor(now / 1000);
  if (!GOOGLE_ISSUERS.has(claims.iss) ||
      !audience.includes(clientId) ||
      (audience.length > 1 && claims.azp !== clientId) ||
      !Number.isFinite(claims.exp) || claims.exp <= nowSeconds ||
      !Number.isFinite(claims.iat) || claims.iat > nowSeconds + 60 ||
      claims.iat < nowSeconds - 3600 ||
      !(expectedNonceHash ? sha256(String(claims.nonce || "")) === expectedNonceHash : safeEqualText(claims.nonce, expectedNonce)) ||
      typeof claims.sub !== "string" || claims.sub.length < 1 ||
      typeof claims.email !== "string" || claims.email.length > 254 ||
      claims.email_verified !== true) {
    throw new Error("Las credenciales verificadas de Google no cumplen los requisitos.");
  }
  return {
    issuer: claims.iss === "accounts.google.com" ? "https://accounts.google.com" : claims.iss,
    subject: claims.sub,
    email: claims.email.trim().toLowerCase(),
    emailVerified: true,
    name: typeof claims.name === "string" ? claims.name.slice(0, 120) : null,
    picture: typeof claims.picture === "string" ? claims.picture : null
  };
}
