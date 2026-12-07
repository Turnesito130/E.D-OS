import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { Pool } from "pg";
import { S3Client, CreateBucketCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { cleanupAbandonedUploads } from "../cloud-maintenance.mjs";
import { createS3ProtocolFixture } from "./s3-protocol-fixture.mjs";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");
const port = 19000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const pool = new Pool({ connectionString: databaseUrl });
const s3 = new S3Client({
  region: "us-east-1", endpoint: "http://127.0.0.1:4566", forcePathStyle: true,
  credentials: { accessKeyId: "edtest", secretAccessKey: "ed_test_password_123" }
});
let child;
let mockS3Server;

async function request(path, { method = "GET", token, appToken, body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(appToken ? { "x-ed-app-token": appToken } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = {};
  try { data = await response.json(); } catch {}
  return { status: response.status, data };
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(base + "/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("API did not become ready");
}

test("API integration: accounts, device pairing, sync isolation and revocation", async t => {
  await pool.query(await readFile(new URL("../schema.sql", import.meta.url), "utf8"));
  for (const migration of [
    "001_eden_id_google_oidc.sql",
    "002_pairing_attempt_limits.sql",
    "003_password_reset_throttles.sql"
  ]) {
    await pool.query(await readFile(new URL("../migrations/" + migration, import.meta.url), "utf8"));
  }
  const fixture = createS3ProtocolFixture();
  mockS3Server = fixture.server;
  await new Promise((resolve, reject) => {
    mockS3Server.once("error", reject);
    mockS3Server.listen(4566, "127.0.0.1", resolve);
  });
  await s3.send(new CreateBucketCommand({ Bucket: "ed-test" }));
  child = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env, PORT: String(port), DATABASE_URL: databaseUrl, CORS_ORIGINS: "https://example.test",
      EDEN_API_RATE_LIMIT: "100",
      S3_ENDPOINT: "http://127.0.0.1:4566", S3_BUCKET: "ed-test",
      S3_ACCESS_KEY_ID: "test-access-key", S3_SECRET_ACCESS_KEY: "test-secret-key",
      S3_REGION: "us-east-1", RESEND_API_KEY: "test-resend-key",
      EDEN_ID_FROM_EMAIL: "no-reply@example.test", EDEN_ID_PUBLIC_URL: "https://example.test"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let logs = "";
  child.stdout.on("data", chunk => { logs += chunk; });
  child.stderr.on("data", chunk => { logs += chunk; });
  t.after(async () => {
    if (child && child.exitCode === null) child.kill("SIGTERM");
    if (child) await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 2000))]);
    if (mockS3Server?.listening) await new Promise(resolve => mockS3Server.close(resolve));
    await pool.query("TRUNCATE eden_password_reset_throttles, pairing_requests, sync_items, devices, sessions, accounts CASCADE");
    await pool.end();
  });
  await waitForServer();

  const email = `test-${Date.now()}@example.test`;
  const password = "correct-horse-battery-staple";
  const registered = await request("/v1/auth/register", { method: "POST", body: { email, password } });
  assert.equal(registered.status, 201);
  const token = registered.data.session.token;
  assert.ok(token);
  assert.equal((await request("/v1/account/me", { token })).status, 200);

  const deniedExport = await request("/v1/account/export", {
    method: "POST", token, body: { password: "wrong-password" }
  });
  assert.equal(deniedExport.status, 401);
  const accountExport = await request("/v1/account/export", {
    method: "POST", token, body: { password }
  });
  assert.equal(accountExport.status, 200);
  assert.equal(accountExport.data.format, "eden-id-account-export-v1");
  assert.equal(accountExport.data.account.email, email);
  assert.ok(Array.isArray(accountExport.data.data.devices));
  assert.ok(Array.isArray(accountExport.data.data.sessions));
  assert.ok(Array.isArray(accountExport.data.data.syncItems));
  assert.ok(Array.isArray(accountExport.data.data.securityEvents));
  assert.equal("password_hash" in accountExport.data, false);
  assert.equal("token" in accountExport.data.data.sessions[0] || false, false);
  assert.equal((await request("/v1/auth/login", { method: "POST", body: { email, password: "incorrect-password" } })).status, 401);
  assert.equal((await request("/v1/auth/register", { method: "POST", body: { email, password } })).status, 409);

  // Recovery responses do not reveal account existence, and the shared DB
  // cooldown canonicalizes email addresses without storing the address itself.
  const recoveryEmail = `unknown-1796651950380@example.test`;
  const recoveryOne = await request("/v1/auth/password-reset/request", {
    method: "POST", body: { email: recoveryEmail }
  });
  const recoveryTwo = await request("/v1/auth/password-reset/request", {
    method: "POST", body: { email: recoveryEmail.toUpperCase() }
  });
  assert.equal(recoveryOne.status, 202);
  assert.equal(recoveryTwo.status, 202);
  assert.deepEqual(recoveryOne.data, recoveryTwo.data);
  const throttleRows = await pool.query(
    "SELECT email_hash FROM eden_password_reset_throttles WHERE email_hash = $1",
    [createHash("sha256").update(recoveryEmail).digest("hex")]
  );
  assert.equal(throttleRows.rowCount, 1);
  assert.match(throttleRows.rows[0].email_hash, /^[a-f0-9]{64}$/);
  assert.equal((await request("/v1/auth/password-reset/complete", {
    method: "POST", body: { token: "x".repeat(43), password }
  })).status, 410);

  const first = await request("/v1/devices", {
    method: "POST", token,
    body: { deviceName: "Equipo principal", deviceType: "computer", platform: "linux" }
  });
  assert.equal(first.status, 201);
  const firstDeviceId = first.data.device.id;
  const firstBinding = await pool.query("SELECT device_id FROM sessions WHERE id = $1", [registered.data.session.id]);
  assert.equal(firstBinding.rows[0].device_id, firstDeviceId);
  assert.equal((await request("/v1/devices", {
    method: "POST", token,
    body: { deviceName: "Equipo duplicado", deviceType: "phone", platform: "android" }
  })).status, 409);

  const pairing = await request("/v1/pairing/requests", {
    method: "POST",
    body: { deviceName: "Segundo dispositivo", deviceType: "phone", platform: "android" }
  });
  assert.equal(pairing.status, 201);
  const pending = await request("/v1/pairing/claim", {
    method: "POST",
    body: { requestId: pairing.data.requestId, pollSecret: pairing.data.pollSecret }
  });
  assert.equal(pending.status, 202);

  const wrongCode = String((Number(pairing.data.pairingCode) + 1) % 100_000_000).padStart(8, "0");
  const badCode = await request("/v1/pairing/approve", {
    method: "POST", token,
    body: { requestId: pairing.data.requestId, pairingCode: wrongCode, approvedByDeviceId: firstDeviceId }
  });
  assert.equal(badCode.status, 404);

  const lockedPairing = await request("/v1/pairing/requests", {
    method: "POST",
    body: { deviceName: "Intento bloqueado", deviceType: "tablet", platform: "android" }
  });
  assert.equal(lockedPairing.status, 201);
  await pool.query("UPDATE pairing_requests SET failed_attempts = 4 WHERE id = $1", [lockedPairing.data.requestId]);
  const wrongFifthCode = String((Number(lockedPairing.data.pairingCode) + 1) % 100_000_000).padStart(8, "0");
  const fifthFailure = await request("/v1/pairing/approve", {
    method: "POST", token,
    body: { requestId: lockedPairing.data.requestId, pairingCode: wrongFifthCode, approvedByDeviceId: firstDeviceId }
  });
  assert.equal(fifthFailure.status, 404);
  const lockedState = await pool.query("SELECT status, failed_attempts FROM pairing_requests WHERE id = $1", [lockedPairing.data.requestId]);
  assert.equal(lockedState.rows[0].status, "rejected");
  assert.equal(lockedState.rows[0].failed_attempts, 5);
  const lockedClaim = await request("/v1/pairing/claim", {
    method: "POST",
    body: { requestId: lockedPairing.data.requestId, pollSecret: lockedPairing.data.pollSecret }
  });
  assert.equal(lockedClaim.status, 410);

  const approved = await request("/v1/pairing/approve", {
    method: "POST", token,
    body: { requestId: pairing.data.requestId, pairingCode: pairing.data.pairingCode, approvedByDeviceId: firstDeviceId }
  });
  assert.equal(approved.status, 200);
  const claimed = await request("/v1/pairing/claim", {
    method: "POST",
    body: { requestId: pairing.data.requestId, pollSecret: pairing.data.pollSecret }
  });
  assert.equal(claimed.status, 200);
  assert.equal(claimed.data.device.id, approved.data.device.id);
  assert.ok(claimed.data.session.token);
  const secondToken = claimed.data.session.token;
  const secondBinding = await pool.query("SELECT device_id FROM sessions WHERE id = $1", [claimed.data.session.id]);
  assert.equal(secondBinding.rows[0].device_id, claimed.data.device.id);
  assert.equal((await request("/v1/pairing/claim", {
    method: "POST",
    body: { requestId: pairing.data.requestId, pollSecret: pairing.data.pollSecret }
  })).status, 409);

  // Comprueba que la cuota bloquea reservas concurrentes que la superarían.
  const quotaRequests = await Promise.all(Array.from({ length: 42 }, (_, index) =>
    request("/v1/cloud/files", {
      method: "POST", token,
      body: {
        fileName: `quota-${index}.bin`,
        contentType: "application/octet-stream",
        sizeBytes: 49 * 1024 * 1024
      }
    })
  ));
  assert.equal(quotaRequests.filter(result => result.status === 201).length, 41, JSON.stringify(quotaRequests.slice(0, 5)));
  assert.equal(quotaRequests.filter(result => result.status === 413).length, 1);
  const reserved = await pool.query(
    "SELECT COALESCE(sum(size_bytes), 0)::bigint AS used, count(*)::int AS files FROM cloud_files WHERE account_id = (SELECT id FROM accounts WHERE email = $1)",
    [email]
  );
  assert.equal(Number(reserved.rows[0].used), 41 * 49 * 1024 * 1024);
  assert.equal(reserved.rows[0].files, 41);

  const created = await request("/v1/sync/items/preferences", {
    method: "PUT", token, body: { expectedVersion: 0, payload: { theme: "light" } }
  });
  assert.equal(created.status, 200);
  assert.equal(created.data.item.version, 1);
  const updated = await request("/v1/sync/items/preferences", {
    method: "PUT", token, body: { expectedVersion: 1, payload: { theme: "dark" } }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.item.version, 2);
  assert.equal((await request("/v1/sync/items/preferences", {
    method: "PUT", token, body: { expectedVersion: 1, payload: { theme: "stale" } }
  })).status, 409);

  // A delete must publish a versioned tombstone so another device does not
  // silently resurrect an older copy during a later sync.
  const deleted = await request("/v1/sync/items/preferences", {
    method: "DELETE", token, body: { expectedVersion: 2 }
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.item.version, 3);
  assert.equal(deleted.data.item.deleted, true);
  assert.equal((await request("/v1/sync/items/preferences", {
    method: "DELETE", token, body: { expectedVersion: 2 }
  })).status, 409);
  const tombstones = await request("/v1/sync/items", { token });
  const preferenceTombstone = tombstones.data.items.find(item => item.item_key === "preferences");
  assert.equal(preferenceTombstone.deleted, true);
  assert.equal(preferenceTombstone.payload, null);
  assert.equal((await request("/v1/sync/items/preferences", {
    method: "PUT", token, body: { expectedVersion: 0, payload: { theme: "resurrected" } }
  })).status, 409);

  // A multi-page read is pinned to one database snapshot. An item changed
  // after page one is deferred to the next sync instead of being skipped or
  // appearing twice in the current snapshot.
  const syncOwner = await pool.query("SELECT id FROM accounts WHERE email = $1", [email]);
  await pool.query(
    `INSERT INTO sync_items (account_id, item_key, payload, version, deleted, updated_at)
     SELECT $1, 'page-' || g::text, jsonb_build_object('n', g), 1, false,
            now() - (g::text || ' milliseconds')::interval
       FROM generate_series(1, 205) AS g`,
    [syncOwner.rows[0].id]
  );
  const firstPage = await request("/v1/sync/items?limit=100", { token });
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.data.items.length, 100);
  assert.equal(firstPage.data.hasMore, true);
  assert.ok(firstPage.data.snapshotAt);
  await pool.query(
    "UPDATE sync_items SET payload = $3::jsonb, version = version + 1, updated_at = now() WHERE account_id = $1 AND item_key = $2",
    [syncOwner.rows[0].id, "page-205", JSON.stringify({ n: 205, changedAfterSnapshot: true })]
  );
  const snapshotItems = [...firstPage.data.items];
  let pageCursor = firstPage.data.nextCursor;
  while (pageCursor) {
    const nextPage = await request("/v1/sync/items?limit=100&cursor=" + encodeURIComponent(pageCursor), { token });
    assert.equal(nextPage.status, 200);
    assert.equal(nextPage.data.snapshotAt, firstPage.data.snapshotAt);
    snapshotItems.push(...nextPage.data.items);
    pageCursor = nextPage.data.nextCursor;
  }
  const snapshotKeys = snapshotItems.map(item => item.item_key);
  assert.equal(new Set(snapshotKeys).size, snapshotKeys.length);
  assert.equal(snapshotKeys.includes("page-205"), false);
  assert.equal(snapshotItems.length, 205); // 205 generated records + one existing tombstone - one deferred update
  const nextSnapshot = await request("/v1/sync/items?limit=500", { token });
  assert.ok(nextSnapshot.data.items.some(item =>
    item.item_key === "page-205" && item.payload.changedAfterSnapshot === true
  ));

  const other = await request("/v1/auth/register", {
    method: "POST", body: { email: `other-${Date.now()}@example.test`, password }
  });
  const otherItems = await request("/v1/sync/items", { token: other.data.session.token });
  assert.equal(otherItems.status, 200);
  assert.equal(otherItems.data.items.length, 0);

  // App credentials are isolated from user sessions and permissions default to deny.
  const appId = "ed.notes";
  const issued = await request("/v1/security/apps", {
    method: "POST", token, body: { appId }
  });
  assert.equal(issued.status, 201);
  assert.equal(typeof issued.data.appToken, "string");
  const listedApps = await request("/v1/security/apps", { token });
  assert.equal(listedApps.status, 200);
  assert.ok(listedApps.data.apps.some(app => app.app_id === appId));
  const initialAppPermissions = await request("/v1/security/app-permissions", { token });
  assert.equal(initialAppPermissions.status, 200);
  assert.ok(initialAppPermissions.data.capabilities.includes("files"));
  assert.equal(initialAppPermissions.data.grants.some(grant => grant.app_id === appId), false);
  assert.equal((await request("/v1/security/authorize", {
    method: "POST", body: { capability: "files" }
  })).status, 401);
  const appToken = issued.data.appToken;
  const deniedByDefault = await request("/v1/security/authorize", {
    method: "POST", appToken, body: { capability: "files" }
  });
  assert.equal(deniedByDefault.status, 403);
  assert.equal(deniedByDefault.data.reason, "permission_not_granted");

  // A grant on another account must never authorize this app's credential.
  const otherApps = await request("/v1/security/apps", { token: other.data.session.token });
  assert.equal(otherApps.data.apps.some(app => app.app_id === appId), false);
  const otherGrant = await request("/v1/security/app-permissions/" + appId, {
    method: "PUT", token: other.data.session.token,
    body: { grants: { files: true } }
  });
  assert.equal(otherGrant.status, 200);
  const stillDenied = await request("/v1/security/authorize", {
    method: "POST", appToken, body: { capability: "files" }
  });
  assert.equal(stillDenied.status, 403);

  const ownerGrant = await request("/v1/security/app-permissions/" + appId, {
    method: "PUT", token, body: { grants: { files: true, camera: false } }
  });
  assert.equal(ownerGrant.status, 200);
  const savedAppPermissions = await request("/v1/security/app-permissions", { token });
  assert.equal(savedAppPermissions.data.grants.find(grant => grant.app_id === appId && grant.capability === "files").granted, true);
  assert.equal(savedAppPermissions.data.grants.find(grant => grant.app_id === appId && grant.capability === "camera").granted, false);
  const allowed = await request("/v1/security/authorize", {
    method: "POST", appToken, body: { capability: "files" }
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.data.allowed, true);
  const deniedCamera = await request("/v1/security/authorize", {
    method: "POST", appToken, body: { capability: "camera" }
  });
  assert.equal(deniedCamera.status, 403);
  assert.equal(deniedCamera.data.reason, "permission_not_granted");

  const revokeApp = await request("/v1/security/apps/" + appId, { method: "DELETE", token });
  assert.equal(revokeApp.status, 200);
  const appsAfterRevoke = await request("/v1/security/apps", { token });
  assert.equal(appsAfterRevoke.data.apps.some(app => app.app_id === appId), false);
  const permissionsAfterRevoke = await request("/v1/security/app-permissions", { token });
  assert.equal(permissionsAfterRevoke.data.grants.find(grant => grant.app_id === appId && grant.capability === "files").granted, false);
  const revokedCredential = await request("/v1/security/authorize", {
    method: "POST", appToken, body: { capability: "files" }
  });
  assert.equal(revokedCredential.status, 401);

  // End-to-end Cloud upload, completion, signed download and deletion through the S3 HTTP fixture.
  const cloudToken = other.data.session.token;
  assert.equal((await request("/v1/cloud/files", { token: cloudToken })).data.files.length, 0);
  const payload = Buffer.from("E.D. Cloud integration test payload");
  const upload = await request("/v1/cloud/files", {
    method: "POST", token: cloudToken,
    body: { fileName: "hello.txt", contentType: "text/plain", sizeBytes: payload.length }
  });
  assert.equal(upload.status, 201);
  const put = await fetch(upload.data.uploadUrl, {
    method: "PUT", headers: upload.data.requiredHeaders, body: payload
  });
  assert.equal(put.status, 200);
  const completed = await request(`/v1/cloud/files/${upload.data.file.id}/complete`, {
    method: "POST", token: cloudToken
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.data.file.status, "completed");
  // File IDs are not authorization: a different account must not read,
  // download, or delete another account's Cloud object.
  assert.equal((await request("/v1/cloud/files", { token })).data.files.length, 0);
  assert.equal((await request(`/v1/cloud/files/${upload.data.file.id}/download`, { token })).status, 404);
  assert.equal((await request(`/v1/cloud/files/${upload.data.file.id}`, {
    method: "DELETE", token
  })).status, 404);
  const download = await request(`/v1/cloud/files/${upload.data.file.id}/download`, { token: cloudToken });
  assert.equal(download.status, 200);
  const downloaded = await fetch(download.data.downloadUrl);
  assert.equal(downloaded.status, 200);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), payload);
  assert.equal((await request(`/v1/cloud/files/${upload.data.file.id}`, {
    method: "DELETE", token: cloudToken
  })).status, 200);

  // An abandoned upload is marked deleting, retried after a storage error,
  // and removed from both LocalStack S3 and PostgreSQL on the next cleanup pass.
  const abandoned = await request("/v1/cloud/files", {
    method: "POST", token: cloudToken,
    body: { fileName: "abandoned.bin", contentType: "application/octet-stream", sizeBytes: payload.length }
  });
  assert.equal(abandoned.status, 201);
  const abandonedPut = await fetch(abandoned.data.uploadUrl, {
    method: "PUT", headers: abandoned.data.requiredHeaders, body: payload
  });
  assert.equal(abandonedPut.status, 200);
  const abandonedObject = await pool.query("SELECT object_key FROM cloud_files WHERE id = $1", [abandoned.data.file.id]);
  assert.equal(abandonedObject.rowCount, 1);
  await pool.query("UPDATE cloud_files SET created_at = now() - interval '2 hours' WHERE id = $1", [abandoned.data.file.id]);
  const failedCleanup = await cleanupAbandonedUploads({
    pool, s3: { send: async () => { throw new Error("simulated temporary S3 outage"); } },
    bucket: "ed-test", olderThanMinutes: 60
  });
  assert.equal(failedCleanup.failed, 1);
  const retryState = await pool.query("SELECT status FROM cloud_files WHERE id = $1", [abandoned.data.file.id]);
  assert.equal(retryState.rows[0].status, "deleting");
  const retriedCleanup = await cleanupAbandonedUploads({ pool, s3, bucket: "ed-test", olderThanMinutes: 60 });
  assert.equal(retriedCleanup.deleted, 1);
  const abandonedRow = await pool.query("SELECT id FROM cloud_files WHERE id = $1", [abandoned.data.file.id]);
  assert.equal(abandonedRow.rowCount, 0);
  await assert.rejects(s3.send(new HeadObjectCommand({
    Bucket: "ed-test", Key: abandonedObject.rows[0].object_key
  })));

  const revokedDevice = await request(`/v1/devices/${firstDeviceId}/revoke`, {
    method: "POST", token: secondToken
  });
  assert.equal(revokedDevice.status, 200);
  assert.equal(revokedDevice.data.revokedSessions, 1);
  assert.equal((await request("/v1/account/me", { token })).status, 401);
  assert.equal((await request("/v1/devices", { token: secondToken })).data.devices.length, 1);

  // Session inventory identifies linked devices and "revoke others" preserves
  // only the session that explicitly requested the operation.
  const extraSessionToken = "test-extra-session-token-for-revoke-others-000000000000";
  const owner = await pool.query("SELECT id FROM accounts WHERE email = $1", [email]);
  await pool.query(
    "INSERT INTO sessions (account_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
    [owner.rows[0].id, createHash("sha256").update(extraSessionToken).digest("hex")]
  );
  const sessionsBeforeRevoke = await request("/v1/security/sessions", { token: secondToken });
  assert.equal(sessionsBeforeRevoke.status, 200);
  assert.ok(sessionsBeforeRevoke.data.sessions.some(session =>
    session.current && session.device_name === "Segundo dispositivo"
  ));
  assert.ok(sessionsBeforeRevoke.data.sessions.some(session => !session.current));
  const revokeOthers = await request("/v1/security/sessions/revoke-others", {
    method: "POST", token: secondToken
  });
  assert.equal(revokeOthers.status, 200);
  assert.equal(revokeOthers.data.revokedSessions, 1);
  assert.equal((await request("/v1/account/me", { token: secondToken })).status, 200);
  assert.equal((await request("/v1/account/me", { token: extraSessionToken })).status, 401);
  const sessionsAfterRevoke = await request("/v1/security/sessions", { token: secondToken });
  assert.equal(sessionsAfterRevoke.data.sessions.length, 1);
  assert.equal(sessionsAfterRevoke.data.sessions[0].current, true);

  assert.equal((await request("/v1/auth/logout", { method: "POST", token: secondToken })).status, 200);
  assert.equal((await request("/v1/account/me", { token: secondToken })).status, 401);
});
