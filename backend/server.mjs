import { createServer } from "node:http";
import { randomBytes, randomInt, timingSafeEqual, createHash } from "node:crypto";
import pg from "pg";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { cleanupAbandonedUploads } from "./cloud-maintenance.mjs";
import { hashPassword, verifyPassword, tokenDigest, validEmail } from "./security-core.mjs";
import { createRateLimiter } from "./rate-limit.mjs";
import { isTrustedApproverSession, canRegisterInitialDevice } from "./auth-policy.mjs";
import { nextPairingFailure } from "./pairing-policy.mjs";
import { decodeSyncCursor, encodeSyncCursor, parseSyncLimit } from "./sync-core.mjs";
import { sha256, randomOpaque, createPkcePair, buildGoogleAuthorizationUrl, exchangeGoogleAuthorizationCode, verifyGoogleIdToken } from "./google-oidc.mjs";

const { Pool } = pg;
const PORT = Number(process.env.PORT || 8787);
const DATABASE_URL = process.env.DATABASE_URL;
const TOKEN_TTL_HOURS = 12;
// A random dummy scrypt hash makes unknown/inactive-account login attempts
// pay the same password-verification cost as an incorrect password.
const DUMMY_PASSWORD_HASH = await hashPassword(randomBytes(32).toString("base64url"));
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_OAUTH_REDIRECT_URI;
const EDEN_ID_APP_ORIGIN = process.env.EDEN_ID_APP_ORIGIN;
const EDEN_ID_PUBLIC_URL = process.env.EDEN_ID_PUBLIC_URL;
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EDEN_ID_FROM_EMAIL = process.env.EDEN_ID_FROM_EMAIL;
const PAIRING_TTL_MINUTES = 5;
const MAX_BODY_BYTES = 16 * 1024;
const pool = DATABASE_URL ? new Pool({ connectionString: DATABASE_URL, ssl: process.env.PGSSLMODE === "require" ? { rejectUnauthorized: true } : undefined }) : null;
const configuredApiRateLimit = Number(process.env.EDEN_API_RATE_LIMIT || 20);
const apiRateLimit = Number.isSafeInteger(configuredApiRateLimit) && configuredApiRateLimit >= 1 && configuredApiRateLimit <= 1_000
  ? configuredApiRateLimit : 20;
const rateLimiter = createRateLimiter({ limit: apiRateLimit, windowMs: 60_000, maxEntries: 5_000 });
// Additional protection for password registration/login attempts. This in-memory
// limiter is per process; production deployments need a shared store across instances.
const authRateLimiter = createRateLimiter({ limit: 8, windowMs: 15 * 60_000, maxEntries: 5_000 });
// Reauthentication-heavy account actions use their own budget so they do not
// consume the login/register attempt allowance.
const sensitiveRateLimiter = createRateLimiter({ limit: 5, windowMs: 15 * 60_000, maxEntries: 5_000 });
const allowedOrigins = new Set((process.env.CORS_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean));
const CLOUD_MAX_FILE_BYTES = 50 * 1024 * 1024;
const CLOUD_QUOTA_BYTES = 2 * 1024 * 1024 * 1024;
const CLOUD_UPLOAD_TTL_MINUTES = 60;
let cleanupRunning = false;
let resetThrottleCleanupAt = 0;
const cloudConfig = {
  endpoint: process.env.S3_ENDPOINT,
  bucket: process.env.S3_BUCKET,
  accessKeyId: process.env.S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  region: process.env.S3_REGION || "us-east-1"
};
const cloudEnabled = [cloudConfig.endpoint, cloudConfig.bucket, cloudConfig.accessKeyId, cloudConfig.secretAccessKey].every(Boolean);
const s3 = cloudEnabled ? new S3Client({
  region: cloudConfig.region, endpoint: cloudConfig.endpoint, forcePathStyle: true,
  credentials: { accessKeyId: cloudConfig.accessKeyId, secretAccessKey: cloudConfig.secretAccessKey }
}) : null;

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer"
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
  });
  res.end(html);
}

function sendEdenPopup(res, targetOrigin, payload) {
  const safePayload = JSON.stringify(payload).replace(/</g, "\\u003c");
  const safeOrigin = JSON.stringify(targetOrigin);
  return sendHtml(res, 200, `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Eden ID</title><body style="font:16px system-ui;padding:2rem;color:#252a32"><p id="status">Autenticación completada. Puedes cerrar esta ventana.</p><script>const payload=${safePayload};const target=${safeOrigin};if(window.opener&&!window.opener.closed){window.opener.postMessage(payload,target);document.getElementById('status').textContent='Listo. Volviendo a Eden…';setTimeout(()=>window.close(),700);}else{document.getElementById('status').textContent='Vuelve a la ventana de Eden para continuar.';}</script></body></html>`);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Cuerpo demasiado grande"), { status: 413 }));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(Object.assign(new Error("JSON no válido"), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

function rateLimit(req, res, limiter = rateLimiter) {
  const result = limiter.consume(req.socket.remoteAddress || "unknown");
  if (result.allowed) return true;
  if (result.reason === "capacity") {
    send(res, 503, { error: "Protección temporalmente saturada. Inténtalo de nuevo más tarde." });
    return false;
  }
  const retryAfterSeconds = Math.max(1, Math.ceil((result.retryAfterMs || 60_000) / 1000));
  res.setHeader("retry-after", String(retryAfterSeconds));
  send(res, 429, { error: "Demasiados intentos. Espera antes de volver a intentarlo." });
  return false;
}


function safeHashEqual(value, expectedHex) {
  const actual = Buffer.from(tokenDigest(value), "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function validDeviceInput(body) {
  const allowedTypes = ["phone", "tablet", "computer", "watch", "earbuds", "other"];
  return typeof body.deviceName === "string" && body.deviceName.trim().length >= 1 &&
    body.deviceName.trim().length <= 60 && allowedTypes.includes(body.deviceType) &&
    typeof body.platform === "string" && body.platform.trim().length >= 1 &&
    body.platform.trim().length <= 40;
}

async function issueSession(client, accountId, deviceId = null) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_HOURS * 3600_000);
  const saved = await client.query(
    "INSERT INTO sessions (account_id, device_id, token_hash, expires_at) VALUES ($1, $2, $3, $4) RETURNING id",
    [accountId, deviceId, tokenDigest(token), expiresAt]
  );
  return { id: saved.rows[0].id, token, expiresAt: expiresAt.toISOString() };
}


async function auditSecurityEvent(db, accountId, eventType, req, details = {}) {
  const ip = req.socket.remoteAddress || null;
  await db.query(
    "INSERT INTO account_security_events (account_id, event_type, ip_address, details) VALUES ($1, $2, $3, $4::jsonb)",
    [accountId, eventType, ip, JSON.stringify(details)]
  );
}

async function authenticatedAccount(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7);
  if (token.length < 40 || token.length > 100) return null;
  const result = await pool.query(
    `SELECT a.id, a.email, s.id AS session_id, s.device_id, s.created_at AS session_created_at, s.expires_at AS session_expires_at
       FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL
        AND s.expires_at > now() AND a.status = 'active'`,
    [tokenDigest(token)]
  );
  const account = result.rows[0] || null;
  if (account?.device_id) {
    await pool.query(
      "UPDATE devices SET last_seen_at = now() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL",
      [account.device_id, account.id]
    );
  }
  return account;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("access-control-allow-headers", "authorization, content-type, x-ed-app-token");
    res.setHeader("access-control-max-age", "600");
  }
  if (req.method === "OPTIONS") {
    if (!origin || !allowedOrigins.has(origin)) return send(res, 403, { error: "Origen no autorizado." });
    res.writeHead(204, { "cache-control": "no-store" });
    return res.end();
  }
  try {
    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { service: "ed-ecosystem-api", status: "ok", version: "0.1.0" });
    }
    if (!pool) return send(res, 503, { error: "Backend sin configurar: falta DATABASE_URL." });


    // Eden ID: Google OIDC start. State, nonce and PKCE are one-use and short-lived.
    if (req.method === "GET" && url.pathname === "/v1/auth/google/start") {
      if (!rateLimit(req, res)) return;
      if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI ||
          !EDEN_ID_APP_ORIGIN || !/^https:\/\//i.test(EDEN_ID_APP_ORIGIN)) {
        return send(res, 503, { error: "Google para Eden ID aún no está configurado en el servidor." });
      }
      const state = randomOpaque(32);
      const nonce = randomOpaque(32);
      const pkce = createPkcePair();
      await pool.query(
        `INSERT INTO oidc_login_challenges
          (state_hash, nonce_hash, code_verifier_hash, code_verifier, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '10 minutes')`,
        [sha256(state), sha256(nonce), sha256(pkce.verifier), pkce.verifier]
      );
      const destination = buildGoogleAuthorizationUrl({
        clientId: GOOGLE_CLIENT_ID, redirectUri: GOOGLE_REDIRECT_URI,
        state, nonce, codeChallenge: pkce.challenge
      });
      res.writeHead(302, { location: destination, "cache-control": "no-store", "referrer-policy": "no-referrer" });
      return res.end();
    }

    // Google returns only to the configured HTTPS callback. Existing Google
    // identities sign in; new identities receive a one-use Eden onboarding token.
    if (req.method === "GET" && url.pathname === "/v1/auth/google/callback") {
      if (!rateLimit(req, res)) return;
      if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI || !EDEN_ID_APP_ORIGIN) {
        return send(res, 503, { error: "Google para Eden ID no está configurado." });
      }
      try {
        const state = url.searchParams.get("state") || "";
        const code = url.searchParams.get("code") || "";
        if (!/^[A-Za-z0-9_-]{40,100}$/.test(state) || !code || code.length > 4096 ||
            url.searchParams.has("error")) throw new Error("Autenticación de Google cancelada o no válida.");
        const client = await pool.connect();
        let challenge;
        try {
          await client.query("BEGIN");
          const found = await client.query(
            `SELECT nonce_hash, code_verifier, code_verifier_hash
               FROM oidc_login_challenges
              WHERE state_hash = $1 AND consumed_at IS NULL AND expires_at > now()
              FOR UPDATE`, [sha256(state)]
          );
          if (!found.rowCount) throw new Error("El intento de acceso ha caducado o ya se ha utilizado.");
          challenge = found.rows[0];
          if (!challenge.code_verifier || sha256(challenge.code_verifier) !== challenge.code_verifier_hash) {
            throw new Error("La comprobación PKCE no es válida.");
          }
          await client.query("UPDATE oidc_login_challenges SET consumed_at = now(), code_verifier = NULL WHERE state_hash = $1", [sha256(state)]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally { client.release(); }

        const tokens = await exchangeGoogleAuthorizationCode({
          code, clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET,
          redirectUri: GOOGLE_REDIRECT_URI, codeVerifier: challenge.code_verifier
        });
        const identity = await verifyGoogleIdToken(tokens.id_token, {
          clientId: GOOGLE_CLIENT_ID, expectedNonceHash: challenge.nonce_hash
        });

        const db = await pool.connect();
        try {
          await db.query("BEGIN");
          const linked = await db.query(
            "SELECT a.id, a.email, a.status FROM external_identities e JOIN accounts a ON a.id=e.account_id WHERE e.issuer=$1 AND e.subject=$2 FOR UPDATE OF a",
            [identity.issuer, identity.subject]
          );
          if (linked.rowCount) {
            const account = linked.rows[0];
            if (account.status !== "active") throw new Error("La cuenta Eden está suspendida.");
            const session = await issueSession(db, account.id);
            await db.query("UPDATE external_identities SET last_login_at=now(), email_at_link=$3, email_verified=true WHERE issuer=$1 AND subject=$2",
              [identity.issuer, identity.subject, identity.email]);
            await auditSecurityEvent(db, account.id, "auth.google.login", req);
            await db.query("COMMIT");
            return sendEdenPopup(res, EDEN_ID_APP_ORIGIN, {
              type: "eden-auth-success", data: { account: { id: account.id, email: account.email }, session }
            });
          }

          const existingEmail = await db.query("SELECT id FROM accounts WHERE lower(email)=lower($1)", [identity.email]);
          if (existingEmail.rowCount) {
            await db.query("ROLLBACK");
            return sendEdenPopup(res, EDEN_ID_APP_ORIGIN, {
              type: "eden-auth-error",
              error: "Ese correo ya tiene una cuenta Eden. Inicia sesión con tu contraseña Eden; la vinculación de Google para cuentas antiguas aún no está disponible."
            });
          }
          const placeholderPassword = await hashPassword(randomOpaque(48));
          const created = await db.query(
            "INSERT INTO accounts (email, password_hash) VALUES ($1,$2) RETURNING id,email",
            [identity.email, placeholderPassword]
          );
          await db.query(
            "INSERT INTO external_identities (account_id,issuer,subject,email_at_link,email_verified) VALUES ($1,$2,$3,$4,true)",
            [created.rows[0].id, identity.issuer, identity.subject, identity.email]
          );
          const onboardingToken = randomOpaque(32);
          await db.query(
            "INSERT INTO eden_onboarding_tokens (token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '20 minutes')",
            [sha256(onboardingToken), created.rows[0].id]
          );
          await auditSecurityEvent(db, created.rows[0].id, "account.google.pending", req);
          await db.query("COMMIT");
          return sendEdenPopup(res, EDEN_ID_APP_ORIGIN, {
            type: "eden-google-onboarding", onboardingToken, email: identity.email
          });
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        } finally { db.release(); }
      } catch (error) {
        return sendEdenPopup(res, EDEN_ID_APP_ORIGIN, {
          type: "eden-auth-error", error: error.message || "No se pudo completar el acceso con Google."
        });
      }
    }

    // Set an independent Eden password after Google has verified the email.
    if (req.method === "POST" && url.pathname === "/v1/auth/google/complete") {
      if (!rateLimit(req, res)) return;
      const body = await readJson(req);
      if (typeof body.onboardingToken !== "string" || body.onboardingToken.length < 40 ||
          body.onboardingToken.length > 100 || typeof body.password !== "string" ||
          body.password.length < 12 || body.password.length > 200) {
        return send(res, 400, { error: "El token o la contraseña no son válidos. Usa entre 12 y 200 caracteres." });
      }
      const passwordHash = await hashPassword(body.password);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const pending = await client.query(
          "SELECT account_id FROM eden_onboarding_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE",
          [sha256(body.onboardingToken)]
        );
        if (!pending.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 410, { error: "El alta ha caducado o ya se ha completado. Vuelve a iniciar con Google." });
        }
        const accountId = pending.rows[0].account_id;
        await client.query("UPDATE accounts SET password_hash=$2 WHERE id=$1", [accountId, passwordHash]);
        await client.query("UPDATE eden_onboarding_tokens SET consumed_at=now() WHERE token_hash=$1", [sha256(body.onboardingToken)]);
        const session = await issueSession(client, accountId);
        const account = await client.query("SELECT id,email FROM accounts WHERE id=$1", [accountId]);
        await auditSecurityEvent(client, accountId, "account.eden_password.created", req);
        await client.query("COMMIT");
        return send(res, 201, { account: account.rows[0], session });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    // Password recovery is enabled only when the server has a transactional
    // email provider configured. The API never reveals whether an email exists.
    if (req.method === "POST" && url.pathname === "/v1/auth/password-reset/request") {
      if (!rateLimit(req, res, authRateLimiter) || !rateLimit(req, res)) return;
      if (!RESEND_API_KEY || !EDEN_ID_FROM_EMAIL || !EDEN_ID_PUBLIC_URL ||
          !/^https:\/\//i.test(EDEN_ID_PUBLIC_URL)) {
        return send(res, 503, { error: "La recuperación todavía no está habilitada: falta configurar el correo seguro del servidor." });
      }
      const body = await readJson(req);
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!validEmail(email)) return send(res, 202, { message: "Si la cuenta existe, recibirás instrucciones de recuperación." });

      // Shared PostgreSQL cooldown prevents recovery-email flooding across API instances.
      // Only a digest of the normalized email is retained.
      const throttle = await pool.query(
        `INSERT INTO eden_password_reset_throttles (email_hash, last_requested_at)
         VALUES ($1, now())
         ON CONFLICT (email_hash) DO UPDATE
           SET last_requested_at = EXCLUDED.last_requested_at
         WHERE eden_password_reset_throttles.last_requested_at <= now() - interval '60 seconds'
         RETURNING email_hash`,
        [sha256(email)]
      );
      if (!throttle.rowCount) {
        return send(res, 202, { message: "Si la cuenta existe, recibirás instrucciones de recuperación." });
      }
      if (Date.now() - resetThrottleCleanupAt > 60 * 60_000) {
        resetThrottleCleanupAt = Date.now();
        await pool.query("DELETE FROM eden_password_reset_throttles WHERE last_requested_at < now() - interval '30 days'");
      }

      const found = await pool.query("SELECT id FROM accounts WHERE lower(email)=lower($1) AND status='active'", [email]);
      if (found.rowCount) {
        const resetToken = randomOpaque(32);
        await pool.query(
          "INSERT INTO eden_password_reset_tokens (token_hash,account_id,expires_at) VALUES ($1,$2,now()+interval '30 minutes')",
          [sha256(resetToken), found.rows[0].id]
        );
        const resetUrl = new URL(EDEN_ID_PUBLIC_URL.replace(/\/+$/, "") + "/apps/reset-password.html");
        // URL fragments are not sent in HTTP requests or Referer headers.
        resetUrl.hash = new URLSearchParams({ token: resetToken }).toString();
        const mail = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: "Bearer " + RESEND_API_KEY, "content-type": "application/json" },
          body: JSON.stringify({
            from: EDEN_ID_FROM_EMAIL, to: [email], subject: "Recupera tu contraseña Eden ID",
            text: "Has solicitado cambiar tu contraseña Eden ID. Este enlace caduca en 30 minutos y solo puede usarse una vez: " + resetUrl.toString() + "\\n\\nSi no lo has solicitado, ignora este correo."
          }),
          signal: AbortSignal.timeout(10000)
        });
        if (!mail.ok) {
          await pool.query("UPDATE eden_password_reset_tokens SET consumed_at=now() WHERE token_hash=$1", [sha256(resetToken)]);
          console.error("Eden ID: el proveedor de correo no pudo enviar un mensaje de recuperación.");
          return send(res, 202, { message: "Si la cuenta existe, recibirás instrucciones de recuperación." });
        }
      }
      return send(res, 202, { message: "Si la cuenta existe, recibirás instrucciones de recuperación." });
    }

    if (req.method === "POST" && url.pathname === "/v1/auth/password-reset/complete") {
      if (!rateLimit(req, res, authRateLimiter) || !rateLimit(req, res)) return;
      const body = await readJson(req);
      if (typeof body.token !== "string" || body.token.length < 40 || body.token.length > 100 ||
          typeof body.password !== "string" || body.password.length < 12 || body.password.length > 200) {
        return send(res, 400, { error: "Enlace o contraseña no válidos. Usa una contraseña de 12 a 200 caracteres." });
      }
      const tokenHash = sha256(body.token);
      // Reject invalid tokens before spending CPU on scrypt; recheck under lock below.
      const candidate = await pool.query(
        "SELECT 1 FROM eden_password_reset_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now()",
        [tokenHash]
      );
      if (!candidate.rowCount) {
        return send(res, 410, { error: "El enlace ha caducado o ya se ha utilizado." });
      }
      const passwordHash = await hashPassword(body.password);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const reset = await client.query(
          "SELECT account_id FROM eden_password_reset_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE",
          [tokenHash]
        );
        if (!reset.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 410, { error: "El enlace ha caducado o ya se ha utilizado." });
        }
        const accountId = reset.rows[0].account_id;
        await client.query("UPDATE accounts SET password_hash=$2 WHERE id=$1", [accountId, passwordHash]);
        await client.query("UPDATE eden_password_reset_tokens SET consumed_at=now() WHERE token_hash=$1", [tokenHash]);
        await client.query("UPDATE eden_password_reset_tokens SET consumed_at=now() WHERE account_id=$1 AND consumed_at IS NULL", [accountId]);
        await client.query("UPDATE sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL", [accountId]);
        await auditSecurityEvent(client, accountId, "auth.password.reset", req);
        await client.query("COMMIT");
        return send(res, 200, { success: true, message: "Contraseña actualizada. Ya puedes iniciar sesión con Eden ID." });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    if (req.method === "POST" && ["/v1/auth/register", "/v1/auth/login"].includes(url.pathname)) {
      if (!rateLimit(req, res, authRateLimiter) || !rateLimit(req, res)) return;
      const body = await readJson(req);
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = body.password;
      if (!validEmail(email) || typeof password !== "string" || password.length < 12 || password.length > 200) {
        return send(res, 400, { error: "Introduce un correo válido y una contraseña de entre 12 y 200 caracteres." });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        let account;
        if (url.pathname.endsWith("/register")) {
          const passwordHash = await hashPassword(password);
          const result = await client.query(
            "INSERT INTO accounts (email, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id, email",
            [email, passwordHash]
          );
          account = result.rows[0];
          if (!account) {
            await client.query("ROLLBACK");
            return send(res, 409, { error: "No se pudo crear la cuenta. Comprueba si el correo ya está registrado." });
          }
        } else {
          const result = await client.query(
            "SELECT id, email, password_hash, status FROM accounts WHERE lower(email) = lower($1)",
            [email]
          );
          account = result.rows[0];
          if (!account || account.status !== "active") {
            await verifyPassword(password, DUMMY_PASSWORD_HASH);
            await client.query("ROLLBACK");
            return send(res, 401, { error: "Correo o contraseña incorrectos." });
          }
          if (!(await verifyPassword(password, account.password_hash))) {
            await client.query("ROLLBACK");
            return send(res, 401, { error: "Correo o contraseña incorrectos." });
          }
        }
        const session = await issueSession(client, account.id);
        await auditSecurityEvent(client, account.id, url.pathname.endsWith("/register") ? "account.registered" : "auth.login", req);
        await client.query("COMMIT");
        return send(res, url.pathname.endsWith("/register") ? 201 : 200, {
          account: { id: account.id, email: account.email },
          session
        });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }


    // A new device creates a short-lived pairing request. Its poll secret is
    // separate from the eight-digit code shown to the user.
    if (req.method === "POST" && url.pathname === "/v1/pairing/requests") {
      if (!rateLimit(req, res)) return;
      const body = await readJson(req);
      if (!validDeviceInput(body)) return send(res, 400, { error: "Datos del dispositivo no válidos." });
      const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
      const pollSecret = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MINUTES * 60_000);
      const result = await pool.query(
        `INSERT INTO pairing_requests
          (code_hash, poll_secret_hash, device_name, device_type, platform, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, expires_at`,
        [tokenDigest(code), tokenDigest(pollSecret), body.deviceName.trim(), body.deviceType, body.platform.trim(), expiresAt]
      );
      return send(res, 201, {
        requestId: result.rows[0].id,
        pairingCode: code,
        pollSecret,
        expiresAt: result.rows[0].expires_at,
        instructions: "Muestra el código en el nuevo dispositivo e introdúcelo desde un dispositivo E.D. ya autorizado."
      });
    }

    // An already authenticated account member approves a pairing request.
    if (req.method === "POST" && url.pathname === "/v1/pairing/approve") {
      if (!rateLimit(req, res)) return;
      const account = await authenticatedAccount(req);
      if (!account) return send(res, 401, { error: "Necesitas una sesión válida para aprobar dispositivos." });
      const body = await readJson(req);
      if (typeof body.requestId !== "string" || typeof body.pairingCode !== "string" ||
          !/^\d{8}$/.test(body.pairingCode) || typeof body.approvedByDeviceId !== "string") {
        return send(res, 400, { error: "Solicitud de aprobación no válida." });
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // A valid account session alone is not enough: the approval must come
        // from the very device bound to that session. Otherwise a stolen session
        // on an unknown browser could claim the ID of a different trusted device.
        if (!isTrustedApproverSession(account.device_id, body.approvedByDeviceId)) {
          await client.query("ROLLBACK");
          return send(res, 403, { error: "La aprobación debe realizarse desde el mismo dispositivo Eden vinculado a esta sesión." });
        }
        const trusted = await client.query(
          "SELECT id FROM devices WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL FOR UPDATE",
          [body.approvedByDeviceId, account.id]
        );
        if (!trusted.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 403, { error: "El dispositivo aprobador no pertenece a esta cuenta o está revocado." });
        }
        const pending = await client.query(
          "SELECT * FROM pairing_requests WHERE id = $1 AND status = 'pending' AND expires_at > now() FOR UPDATE",
          [body.requestId]
        );
        if (!pending.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 404, { error: "Solicitud inexistente, código incorrecto o solicitud caducada." });
        }
        const request = pending.rows[0];
        if (!safeHashEqual(body.pairingCode, request.code_hash)) {
          const failure = nextPairingFailure(request.failed_attempts);
          if (!failure) {
            await client.query("ROLLBACK");
            return send(res, 410, { error: "La solicitud está bloqueada o ya alcanzó el máximo de intentos." });
          }
          const failedAttempts = await client.query(
            `UPDATE pairing_requests
                SET failed_attempts = $2,
                    status = CASE WHEN $3 THEN 'rejected' ELSE status END
              WHERE id = $1
              RETURNING failed_attempts, status`,
            [request.id, failure.attempts, failure.locked]
          );
          await auditSecurityEvent(client, account.id, "device.pairing.code_failed", req, {
            requestId: request.id,
            failedAttempts: failedAttempts.rows[0].failed_attempts
          });
          await client.query("COMMIT");
          return send(res, 404, {
            error: failure.locked
              ? "Solicitud bloqueada tras cinco códigos incorrectos. Crea una nueva solicitud."
              : "Código incorrecto. La solicitud sigue disponible con intentos limitados."
          });
        }
        const device = await client.query(
          `INSERT INTO devices (account_id, device_name, device_type, platform)
           VALUES ($1, $2, $3, $4)
           RETURNING id, device_name, device_type, platform`,
          [account.id, request.device_name, request.device_type, request.platform]
        );
        await client.query(
          `UPDATE pairing_requests
              SET status = 'approved', account_id = $2, device_id = $3, approved_by_device_id = $4
            WHERE id = $1`,
          [request.id, account.id, device.rows[0].id, body.approvedByDeviceId]
        );
        await auditSecurityEvent(client, account.id, "device.pairing.approved", req, {
          requestId: request.id, deviceId: device.rows[0].id, approvedByDeviceId: body.approvedByDeviceId
        });
        await client.query("COMMIT");
        return send(res, 200, { success: true, device: device.rows[0], message: "Dispositivo aprobado. El nuevo equipo puede completar el emparejamiento." });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    // The new device exchanges its private poll secret for one session exactly once.
    if (req.method === "POST" && url.pathname === "/v1/pairing/claim") {
      if (!rateLimit(req, res)) return;
      const body = await readJson(req);
      if (typeof body.requestId !== "string" || typeof body.pollSecret !== "string" ||
          body.pollSecret.length < 40 || body.pollSecret.length > 100) {
        return send(res, 400, { error: "Datos de emparejamiento no válidos." });
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          "SELECT * FROM pairing_requests WHERE id = $1 FOR UPDATE",
          [body.requestId]
        );
        if (!result.rowCount || !safeHashEqual(body.pollSecret, result.rows[0].poll_secret_hash)) {
          await client.query("ROLLBACK");
          return send(res, 404, { error: "Solicitud no encontrada." });
        }
        const pairing = result.rows[0];
        if (pairing.expires_at <= new Date() || pairing.status === "rejected") {
          await client.query("ROLLBACK");
          return send(res, 410, { error: "La solicitud ha caducado o fue rechazada." });
        }
        if (pairing.status === "pending") {
          await client.query("ROLLBACK");
          return send(res, 202, { status: "pending", message: "Esperando aprobación desde tu otro dispositivo." });
        }
        if (pairing.status !== "approved" || !pairing.account_id || !pairing.device_id) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "Esta solicitud ya fue utilizada." });
        }
        const session = await issueSession(client, pairing.account_id, pairing.device_id);
        await client.query(
          "UPDATE pairing_requests SET status = 'claimed', claimed_at = now() WHERE id = $1",
          [pairing.id]
        );
        const device = await client.query(
          "SELECT id, device_name, device_type, platform FROM devices WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL",
          [pairing.device_id, pairing.account_id]
        );
        if (!device.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 410, { error: "El dispositivo fue revocado antes de completar el emparejamiento." });
        }
        await auditSecurityEvent(client, pairing.account_id, "device.pairing.claimed", req, {
          requestId: pairing.id, deviceId: pairing.device_id
        });
        await client.query("COMMIT");
        return send(res, 200, {
          status: "claimed",
          account: { id: pairing.account_id },
          device: device.rows[0],
          session
        });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    // Las aplicaciones se autentican con credenciales propias, nunca con el token de sesión del usuario.
    if (req.method === "POST" && url.pathname === "/v1/security/authorize") {
      if (!rateLimit(req, res)) return;
      const appToken = req.headers["x-ed-app-token"] || "";
      if (typeof appToken !== "string" || appToken.length < 40 || appToken.length > 100) {
        return send(res, 401, { allowed: false, reason: "invalid_app_credential" });
      }
      const body = await readJson(req);
      const { APP_CAPABILITIES, permissionDecision } = await import("./security-permissions.mjs");
      if (!APP_CAPABILITIES.includes(body.capability)) return send(res, 400, { allowed: false, error: "Capacidad no reconocida." });
      const credential = await pool.query(
        `SELECT id, account_id, app_id FROM app_credentials
          WHERE token_hash = $1 AND revoked_at IS NULL`, [tokenDigest(appToken)]
      );
      if (!credential.rowCount) return send(res, 401, { allowed: false, reason: "invalid_app_credential" });
      const app = credential.rows[0];
      const grantResult = await pool.query(
        "SELECT granted FROM app_permission_grants WHERE account_id = $1 AND app_id = $2 AND capability = $3",
        [app.account_id, app.app_id, body.capability]
      );
      const decision = permissionDecision({ credentialActive: true, grant: grantResult.rows[0]?.granted === true });
      await pool.query("UPDATE app_credentials SET last_used_at = now() WHERE id = $1", [app.id]);
      await auditSecurityEvent(pool, app.account_id, decision.allowed ? "app.access.allowed" : "app.access.denied", req, { appId: app.app_id, capability: body.capability, reason: decision.reason });
      return send(res, decision.allowed ? 200 : 403, { ...decision, appId: app.app_id, capability: body.capability });
    }


    const account = await authenticatedAccount(req);
    if (!account) return send(res, 401, { error: "Sesión no válida o caducada." });

    // Registro y revocación de credenciales de aplicaciones (requiere sesión del titular).
    if (req.method === "GET" && url.pathname === "/v1/security/apps") {
      const result = await pool.query(
        `SELECT app_id, created_at, last_used_at
           FROM app_credentials
          WHERE account_id = $1 AND revoked_at IS NULL
          ORDER BY app_id LIMIT 200`,
        [account.id]
      );
      return send(res, 200, { apps: result.rows });
    }

    if (req.method === "POST" && url.pathname === "/v1/security/apps") {
      if (!rateLimit(req, res)) return;
      const body = await readJson(req);
      const { validAppId } = await import("./security-permissions.mjs");
      if (!validAppId(body.appId)) return send(res, 400, { error: "Identificador de aplicación no válido." });
      const appToken = randomBytes(32).toString("base64url");
      await pool.query(
        `INSERT INTO app_credentials (account_id, app_id, token_hash, revoked_at)
         VALUES ($1, $2, $3, NULL)
         ON CONFLICT (account_id, app_id)
         DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now(), last_used_at = NULL, revoked_at = NULL`,
        [account.id, body.appId, tokenDigest(appToken)]
      );
      await auditSecurityEvent(pool, account.id, "app.credential.issued", req, { appId: body.appId });
      return send(res, 201, { appId: body.appId, appToken, warning: "Guarda este secreto ahora. No volverá a mostrarse." });
    }

    if (req.method === "DELETE" && url.pathname.startsWith("/v1/security/apps/")) {
      const appId = url.pathname.slice("/v1/security/apps/".length);
      const { validAppId } = await import("./security-permissions.mjs");
      if (!validAppId(appId)) return send(res, 400, { error: "Identificador de aplicación no válido." });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          "UPDATE app_credentials SET revoked_at = now() WHERE account_id = $1 AND app_id = $2 AND revoked_at IS NULL RETURNING id",
          [account.id, appId]
        );
        if (!result.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 404, { error: "Aplicación no encontrada o ya revocada." });
        }
        await client.query(
          "UPDATE app_permission_grants SET granted = false, updated_at = now() WHERE account_id = $1 AND app_id = $2",
          [account.id, appId]
        );
        await auditSecurityEvent(client, account.id, "app.credential.revoked", req, { appId });
        await client.query("COMMIT");
        return send(res, 200, { success: true, appId });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }


    // Privacidad: permisos por aplicación, denegados por defecto.
    // Solo se modifica la cuenta autenticada; el servidor valida capacidades conocidas.
    if (req.method === "GET" && url.pathname === "/v1/security/app-permissions") {
      const result = await pool.query(
        "SELECT app_id, capability, granted, updated_at FROM app_permission_grants WHERE account_id = $1 ORDER BY app_id, capability",
        [account.id]
      );
      return send(res, 200, { capabilities: ["microphone", "camera", "location", "files", "notifications"], grants: result.rows });
    }

    const appPermissionMatch = url.pathname.match(/^\/v1\/security\/app-permissions\/([a-z0-9][a-z0-9._-]{0,63})$/);
    if (req.method === "PUT" && appPermissionMatch) {
      const { normalizePermissionGrant } = await import("./security-permissions.mjs");
      const body = await readJson(req);
      const grants = normalizePermissionGrant(body.grants);
      if (!grants) return send(res, 400, { error: "Permisos no válidos. Solo se admiten microphone, camera, location, files y notifications con valores booleanos." });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const [capability, granted] of Object.entries(grants)) {
          await client.query(
            `INSERT INTO app_permission_grants (account_id, app_id, capability, granted, updated_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (account_id, app_id, capability)
             DO UPDATE SET granted = EXCLUDED.granted, updated_at = now()`,
            [account.id, appPermissionMatch[1], capability, granted]
          );
        }
        await auditSecurityEvent(client, account.id, "app.permissions.updated", req, { appId: appPermissionMatch[1] });
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
      return send(res, 200, { success: true, appId: appPermissionMatch[1], grants });
    }


    if (req.method === "GET" && url.pathname === "/v1/security/sessions") {
      const result = await pool.query(
        `SELECT s.id, s.created_at, s.expires_at, s.revoked_at,
                (s.id = $2::uuid) AS current,
                d.device_name, d.device_type, d.platform
           FROM sessions s
           LEFT JOIN devices d ON d.id = s.device_id AND d.account_id = s.account_id
          WHERE s.account_id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
          ORDER BY s.created_at DESC LIMIT 100`,
        [account.id, account.session_id]
      );
      return send(res, 200, { sessions: result.rows });
    }

    if (req.method === "POST" && url.pathname === "/v1/security/sessions/revoke-others") {
      // This authenticated operation is idempotent and cannot create resources;
      // avoid consuming the shared low-volume IP budget used by normal API reads.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const revoked = await client.query(
          `UPDATE sessions
              SET revoked_at = now()
            WHERE account_id = $1 AND id <> $2
              AND revoked_at IS NULL AND expires_at > now()
            RETURNING id`,
          [account.id, account.session_id]
        );
        await auditSecurityEvent(client, account.id, "session.others_revoked", req, {
          count: revoked.rowCount
        });
        await client.query("COMMIT");
        return send(res, 200, {
          success: true,
          revokedSessions: revoked.rowCount,
          message: revoked.rowCount
            ? "Se han cerrado las demás sesiones. Esta sesión sigue abierta."
            : "No había otras sesiones activas."
        });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    const sessionRevokeMatch = url.pathname.match(/^\/v1\/security\/sessions\/([0-9a-f-]{36})$/i);
    if (req.method === "DELETE" && sessionRevokeMatch) {
      const result = await pool.query(
        "UPDATE sessions SET revoked_at = now() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL RETURNING id",
        [sessionRevokeMatch[1], account.id]
      );
      if (!result.rowCount) return send(res, 404, { error: "Sesión no encontrada o ya revocada." });
      await auditSecurityEvent(pool, account.id, "session.revoked", req, { sessionId: sessionRevokeMatch[1] });
      return send(res, 200, { success: true });
    }

    if (req.method === "GET" && url.pathname === "/v1/security/events") {
      const result = await pool.query(
        `SELECT event_type, created_at, ip_address
           FROM account_security_events WHERE account_id = $1
          ORDER BY created_at DESC LIMIT 100`, [account.id]
      );
      return send(res, 200, { events: result.rows });
    }

    if (req.method === "POST" && url.pathname === "/v1/auth/change-password") {
      if (!rateLimit(req, res, sensitiveRateLimiter)) return;
      const body = await readJson(req);
      if (typeof body.currentPassword !== "string" || typeof body.newPassword !== "string" ||
          body.newPassword.length < 12 || body.newPassword.length > 200) {
        return send(res, 400, { error: "La contraseña nueva debe tener entre 12 y 200 caracteres." });
      }
      const found = await pool.query("SELECT password_hash FROM accounts WHERE id = $1 AND status = 'active'", [account.id]);
      if (!found.rowCount || !(await verifyPassword(body.currentPassword, found.rows[0].password_hash))) {
        return send(res, 401, { error: "La contraseña actual no es correcta." });
      }
      if (body.currentPassword === body.newPassword) return send(res, 400, { error: "La contraseña nueva debe ser distinta." });
      const newHash = await hashPassword(body.newPassword);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("UPDATE accounts SET password_hash = $2 WHERE id = $1", [account.id, newHash]);
        await client.query("UPDATE sessions SET revoked_at = now() WHERE account_id = $1 AND id <> $2 AND revoked_at IS NULL", [account.id, account.session_id]);
        await auditSecurityEvent(client, account.id, "auth.password_changed", req);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
      return send(res, 200, { success: true, message: "Contraseña actualizada. Se han cerrado las demás sesiones." });
    }

    if (req.method === "GET" && url.pathname === "/v1/account/me") {
      return send(res, 200, { account });
    }

    // Export only the authenticated account's own data. Reauthentication is
    // required and secret material (password hashes, session tokens, app tokens)
    // is deliberately excluded. Cloud export contains metadata, not file bytes.
    if (req.method === "POST" && url.pathname === "/v1/account/export") {
      if (!rateLimit(req, res, sensitiveRateLimiter)) return;
      const body = await readJson(req);
      if (typeof body.password !== "string" || body.password.length > 200) {
        return send(res, 400, { error: "Confirma tu contraseña para preparar la exportación." });
      }
      const credential = await pool.query(
        "SELECT password_hash FROM accounts WHERE id = $1 AND status = 'active'",
        [account.id]
      );
      if (!credential.rowCount || !(await verifyPassword(body.password, credential.rows[0].password_hash))) {
        await auditSecurityEvent(pool, account.id, "account.export.denied", req);
        return send(res, 401, { error: "La contraseña no es correcta." });
      }
      await auditSecurityEvent(pool, account.id, "account.exported", req);
      const [devices, sessions, syncItems, securityEvents, appGrants, cloudFiles] = await Promise.all([
        pool.query("SELECT id, device_name, device_type, platform, created_at, last_seen_at, revoked_at FROM devices WHERE account_id = $1 ORDER BY created_at", [account.id]),
        pool.query("SELECT id, device_id, created_at, expires_at, revoked_at FROM sessions WHERE account_id = $1 ORDER BY created_at", [account.id]),
        pool.query("SELECT item_key, payload, version, deleted, updated_at FROM sync_items WHERE account_id = $1 ORDER BY item_key", [account.id]),
        pool.query("SELECT event_type, ip_address, details, created_at FROM account_security_events WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1000", [account.id]),
        pool.query("SELECT app_id, capability, granted, updated_at FROM app_permission_grants WHERE account_id = $1 ORDER BY app_id, capability", [account.id]),
        pool.query("SELECT id, file_name, content_type, size_bytes, status, created_at, completed_at FROM cloud_files WHERE account_id = $1 ORDER BY created_at", [account.id])
      ]);
      return send(res, 200, {
        exportedAt: new Date().toISOString(),
        format: "eden-id-account-export-v1",
        account: { id: account.id, email: account.email },
        data: {
          devices: devices.rows, sessions: sessions.rows, syncItems: syncItems.rows,
          securityEvents: securityEvents.rows, appPermissions: appGrants.rows,
          cloudFileMetadata: cloudFiles.rows
        },
        exclusions: ["passwords and password hashes", "session and application credentials", "password reset and OIDC secrets", "binary file contents"]
      });
    }

    if (req.method === "POST" && url.pathname === "/v1/auth/logout") {
      const token = (req.headers.authorization || "").slice(7);
      await pool.query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [tokenDigest(token)]);
      await auditSecurityEvent(pool, account.id, "auth.logout", req);
      return send(res, 200, { success: true });
    }


    // Small JSON sync records with optimistic version checks. This is not file sync.
    if (req.method === "GET" && url.pathname === "/v1/sync/items") {
      let limit;
      let cursor;
      let snapshotAt;
      try {
        limit = parseSyncLimit(url.searchParams.get("limit"));
        const rawCursor = url.searchParams.get("cursor");
        cursor = rawCursor === null ? null : decodeSyncCursor(rawCursor);
        snapshotAt = cursor?.snapshotAt ?? null;
      } catch (error) {
        return send(res, 400, { error: error.message });
      }
      if (!snapshotAt) {
        const snapshot = await pool.query(
          `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS snapshot_at`
        );
        snapshotAt = snapshot.rows[0].snapshot_at;
      }
      const result = await pool.query(
        `SELECT item_key, payload, version, deleted,
                 to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
           FROM sync_items
          WHERE account_id = $1
            AND updated_at <= $2::timestamptz
            AND ($3::timestamptz IS NULL OR (updated_at, item_key) < ($3::timestamptz, $4::text))
          ORDER BY updated_at DESC, item_key DESC
          LIMIT $5`,
        [account.id, snapshotAt, cursor?.updatedAt ?? null, cursor?.itemKey ?? null, limit + 1]
      );
      const hasMore = result.rows.length > limit;
      const items = hasMore ? result.rows.slice(0, limit) : result.rows;
      const nextCursor = hasMore && items.length ? encodeSyncCursor(items[items.length - 1], snapshotAt) : null;
      return send(res, 200, { items, nextCursor, hasMore, snapshotAt });
    }

    const syncMatch = url.pathname.match(/^\/v1\/sync\/items\/([a-zA-Z0-9._-]{1,100})$/);
    if (req.method === "PUT" && syncMatch) {
      const body = await readJson(req);
      if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0 ||
          body.expectedVersion > 2_000_000_000 ||
          body.payload === undefined || Buffer.byteLength(JSON.stringify(body.payload)) > 12_000) {
        return send(res, 400, { error: "Se requiere expectedVersion y un payload JSON de hasta 12 KB." });
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Serialize first-write and update races for the same account/key.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
          [account.id, syncMatch[1]]
        );
        const current = await client.query(
          "SELECT version, deleted FROM sync_items WHERE account_id = $1 AND item_key = $2 FOR UPDATE",
          [account.id, syncMatch[1]]
        );
        const version = current.rowCount ? current.rows[0].version : 0;
        if (version !== body.expectedVersion || (current.rowCount && current.rows[0].deleted)) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "Conflicto de sincronización.", currentVersion: version });
        }
        const saved = await client.query(
          `INSERT INTO sync_items (account_id, item_key, payload, version, deleted, updated_at)
           VALUES ($1, $2, $3::jsonb, 1, false, now())
           ON CONFLICT (account_id, item_key)
           DO UPDATE SET payload = EXCLUDED.payload, version = sync_items.version + 1,
                         deleted = false, updated_at = now()
           RETURNING item_key, payload, version, deleted, updated_at`,
          [account.id, syncMatch[1], JSON.stringify(body.payload)]
        );
        await client.query("COMMIT");
        return send(res, 200, { item: saved.rows[0] });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    if (req.method === "DELETE" && syncMatch) {
      const body = await readJson(req);
      if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1) {
        return send(res, 400, { error: "Se requiere expectedVersion para borrar." });
      }
      const result = await pool.query(
        `UPDATE sync_items SET payload = NULL, deleted = true,
                version = version + 1, updated_at = now()
          WHERE account_id = $1 AND item_key = $2 AND version = $3 AND deleted = false
          RETURNING item_key, version, deleted, updated_at`,
        [account.id, syncMatch[1], body.expectedVersion]
      );
      if (!result.rowCount) return send(res, 409, { error: "Conflicto: el elemento cambió o no existe." });
      return send(res, 200, { item: result.rows[0] });
    }

    // File bytes live in S3-compatible object storage; PostgreSQL stores metadata only.
    if (url.pathname === "/v1/cloud/files" && req.method === "GET") {
      if (!cloudEnabled) return send(res, 503, { error: "E.D. Cloud no está configurado: falta el almacenamiento S3." });
      const result = await pool.query(
        `SELECT id, file_name, content_type, size_bytes, status, created_at, completed_at
           FROM cloud_files WHERE account_id = $1 AND status = 'completed'
          ORDER BY created_at DESC LIMIT 500`, [account.id]
      );
      return send(res, 200, { files: result.rows, maxFileBytes: CLOUD_MAX_FILE_BYTES, quotaBytes: CLOUD_QUOTA_BYTES });
    }

    if (url.pathname === "/v1/cloud/files" && req.method === "POST") {
      if (!cloudEnabled) return send(res, 503, { error: "E.D. Cloud no está configurado: falta el almacenamiento S3." });
      const body = await readJson(req);
      const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
      const contentType = typeof body.contentType === "string" ? body.contentType.trim() : "";
      const sizeBytes = body.sizeBytes;
      const invalidFileName = !fileName || fileName.length > 180 || fileName.includes("/") || fileName.includes("\\") || /[\x00-\x1f]/.test(fileName);
      const invalidContentType = !contentType || contentType.length > 150;
      const invalidSize = !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > CLOUD_MAX_FILE_BYTES;
      if (invalidFileName || invalidContentType || invalidSize) {
        return send(res, 400, {
          error: "Archivo no válido. Máximo 50 MB; nombre y tipo MIME obligatorios."
        });
      }
      const id = randomBytes(16).toString("hex");
      const objectKey = `${account.id}/${id}`;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Serializa reservas de cuota por cuenta para evitar que cargas
        // concurrentes reserven simultáneamente el mismo espacio disponible.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext($1), hashtext('ed-cloud-quota'))",
          [account.id]
        );
        const usage = await client.query(
          "SELECT COALESCE(sum(size_bytes), 0)::bigint AS used FROM cloud_files WHERE account_id = $1 AND status IN ('uploading', 'completed', 'deleting')",
          [account.id]
        );
        if (Number(usage.rows[0].used) + sizeBytes > CLOUD_QUOTA_BYTES) {
          await client.query("ROLLBACK");
          return send(res, 413, { error: "Superarías la cuota experimental de 2 GB de E.D. Cloud." });
        }
        await client.query(
          `INSERT INTO cloud_files (id, account_id, object_key, file_name, content_type, size_bytes, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'uploading')`,
          [id, account.id, objectKey, fileName, contentType, sizeBytes]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }

      try {
        const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({
          Bucket: cloudConfig.bucket, Key: objectKey, ContentType: contentType
        }), { expiresIn: 300 });
        return send(res, 201, { file: { id, fileName, contentType, sizeBytes, status: "uploading" }, uploadUrl, uploadMethod: "PUT", requiredHeaders: { "content-type": contentType }, expiresInSeconds: 300 });
      } catch (error) {
        await pool.query("DELETE FROM cloud_files WHERE id = $1 AND account_id = $2 AND status = 'uploading'", [id, account.id]);
        throw error;
      }
    }

    const cloudFileMatch = url.pathname.match(/^\/v1\/cloud\/files\/([a-f0-9]{32})(?:\/(complete|download))?$/);
    if (cloudFileMatch) {
      if (!cloudEnabled) return send(res, 503, { error: "E.D. Cloud no está configurado: falta el almacenamiento S3." });
      const [, fileId, action] = cloudFileMatch;
      const found = await pool.query("SELECT * FROM cloud_files WHERE id = $1 AND account_id = $2", [fileId, account.id]);
      if (!found.rowCount) return send(res, 404, { error: "Archivo no encontrado." });
      const file = found.rows[0];
      if (req.method === "POST" && action === "complete") {
        if (file.status !== "uploading") return send(res, 409, { error: "El archivo no está esperando una carga." });
        let head;
        try { head = await s3.send(new HeadObjectCommand({ Bucket: cloudConfig.bucket, Key: file.object_key })); }
        catch { return send(res, 409, { error: "No se ha encontrado el archivo cargado en el almacenamiento." }); }
        if (Number(head.ContentLength) !== Number(file.size_bytes) || head.ContentType !== file.content_type) {
          await s3.send(new DeleteObjectCommand({ Bucket: cloudConfig.bucket, Key: file.object_key }));
          await pool.query("DELETE FROM cloud_files WHERE id = $1 AND account_id = $2", [fileId, account.id]);
          return send(res, 400, { error: "El tamaño o tipo del archivo no coincide; carga descartada." });
        }
        const completed = await pool.query(
          "UPDATE cloud_files SET status = 'completed', completed_at = now() WHERE id = $1 AND account_id = $2 AND status = 'uploading' RETURNING id, file_name, content_type, size_bytes, status, completed_at",
          [fileId, account.id]
        );
        if (!completed.rowCount) return send(res, 409, { error: "La carga caducó o está siendo limpiada. Vuelve a subir el archivo." });
        return send(res, 200, { file: completed.rows[0] });
      }
      if (req.method === "GET" && action === "download") {
        if (file.status !== "completed") return send(res, 409, { error: "El archivo todavía no está disponible." });
        const downloadUrl = await getSignedUrl(s3, new GetObjectCommand({
          Bucket: cloudConfig.bucket, Key: file.object_key,
          ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.file_name)}`
        }), { expiresIn: 300 });
        return send(res, 200, { downloadUrl, expiresInSeconds: 300 });
      }
      if (req.method === "DELETE" && !action) {
        await s3.send(new DeleteObjectCommand({ Bucket: cloudConfig.bucket, Key: file.object_key }));
        await pool.query("DELETE FROM cloud_files WHERE id = $1 AND account_id = $2", [fileId, account.id]);
        return send(res, 200, { success: true });
      }
      return send(res, 405, { error: "Método no permitido para este archivo." });
    }

    if (req.method === "GET" && url.pathname === "/v1/devices") {
      const result = await pool.query(
        `SELECT id, device_name, device_type, platform, created_at, last_seen_at
           FROM devices WHERE account_id = $1 AND revoked_at IS NULL
          ORDER BY last_seen_at DESC`,
        [account.id]
      );
      return send(res, 200, { devices: result.rows });
    }

    if (req.method === "POST" && url.pathname === "/v1/devices") {
      const body = await readJson(req);
      if (!validDeviceInput(body)) return send(res, 400, { error: "Datos del dispositivo no válidos." });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Lock the account row so two first-device registrations cannot race.
        await client.query("SELECT id FROM accounts WHERE id = $1 FOR UPDATE", [account.id]);
        const existingDevices = await client.query(
          "SELECT 1 FROM devices WHERE account_id = $1 AND revoked_at IS NULL LIMIT 1",
          [account.id]
        );
        if (!canRegisterInitialDevice(account.device_id, existingDevices.rowCount)) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "Esta cuenta ya tiene un dispositivo o la sesión ya está vinculada. Para añadir otro, utiliza el emparejamiento aprobado." });
        }
        const result = await client.query(
          `INSERT INTO devices (account_id, device_name, device_type, platform)
           VALUES ($1, $2, $3, $4)
           RETURNING id, device_name, device_type, platform, created_at, last_seen_at`,
          [account.id, body.deviceName.trim(), body.deviceType, body.platform.trim()]
        );
        const bound = await client.query(
          "UPDATE sessions SET device_id = $2 WHERE id = $1 AND account_id = $3 AND device_id IS NULL AND revoked_at IS NULL RETURNING id",
          [account.session_id, result.rows[0].id, account.id]
        );
        if (!bound.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 409, { error: "La sesión ya no puede vincularse a este dispositivo. Vuelve a iniciar sesión." });
        }
        await auditSecurityEvent(client, account.id, "device.initial_registered", req, {
          deviceId: result.rows[0].id
        });
        await client.query("COMMIT");
        return send(res, 201, { device: result.rows[0] });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const revokeMatch = url.pathname.match(/^\/v1\/devices\/([0-9a-f-]{36})\/revoke$/i);
    if (req.method === "POST" && revokeMatch) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query(
          "UPDATE devices SET revoked_at = now() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL RETURNING id",
          [revokeMatch[1], account.id]
        );
        if (!result.rowCount) {
          await client.query("ROLLBACK");
          return send(res, 404, { error: "Dispositivo no encontrado o ya revocado." });
        }
        const revokedSessions = await client.query(
          "UPDATE sessions SET revoked_at = now() WHERE device_id = $1 AND account_id = $2 AND revoked_at IS NULL RETURNING id",
          [revokeMatch[1], account.id]
        );
        await auditSecurityEvent(client, account.id, "device.revoked", req, {
          deviceId: revokeMatch[1], revokedSessions: revokedSessions.rowCount
        });
        await client.query("COMMIT");
        return send(res, 200, { success: true, revokedSessions: revokedSessions.rowCount });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }

    return send(res, 404, { error: "Ruta no encontrada." });
  } catch (error) {
    if (error.status) return send(res, error.status, { error: error.message });
    console.error("Error interno de E.D. API:", error.message);
    return send(res, 500, { error: "Error interno del servicio." });
  }
});

async function runCloudCleanup() {
  if (!cloudEnabled || !pool || cleanupRunning) return;
  cleanupRunning = true;
  try {
    const result = await cleanupAbandonedUploads({
      pool, s3, bucket: cloudConfig.bucket, olderThanMinutes: CLOUD_UPLOAD_TTL_MINUTES
    });
    if (result.deleted || result.failed) {
      console.log(`E.D. Cloud cleanup: ${result.deleted} eliminados, ${result.failed} pendientes`);
    }
  } catch (error) {
    console.error("E.D. Cloud cleanup falló:", error.message);
  } finally { cleanupRunning = false; }
}

server.listen(PORT, () => {
  console.log(`E.D. Ecosystem API escuchando en el puerto ${PORT}`);
  const startupCleanup = setTimeout(runCloudCleanup, 30_000);
  startupCleanup.unref();
  const cleanupInterval = setInterval(runCloudCleanup, 15 * 60_000);
  cleanupInterval.unref();
});

process.on("SIGTERM", async () => {
  server.close();
  if (pool) await pool.end();
});
