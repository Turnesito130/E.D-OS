import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

function loadQueue() {
  const values = new Map();
  const storage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); }
  };
  const window = { localStorage: storage };
  vm.runInNewContext(
    awaitableSource,
    { window, TextEncoder, Object, JSON, Number, Date, String, RegExp },
    { filename: "sync-queue.js" }
  );
  return window.EDOSyncQueue;
}

const awaitableSource = await readFile(new URL("../js/sync-queue.js", import.meta.url), "utf8");

test("sync queue removes the exact change acknowledged by the server", () => {
  const queueApi = loadQueue();
  const queue = Object.create(null);
  const original = { theme: "light" };
  assert.equal(queueApi.enqueue(queue, "preferences", original, 4, 100).ok, true);
  const sent = { ...queue.preferences };
  assert.equal(queueApi.removeIfUnchanged(queue, "preferences", sent), true);
  assert.equal(Object.hasOwn(queue, "preferences"), false);
});

test("sync queue preserves a newer edit made while an older request is in flight", () => {
  const queueApi = loadQueue();
  const queue = Object.create(null);
  assert.equal(queueApi.enqueue(queue, "preferences", { theme: "light" }, 4, 100).ok, true);
  const inFlight = { ...queue.preferences };

  // Simulate the user editing the same key before the old HTTP request returns.
  assert.equal(queueApi.enqueue(queue, "preferences", { theme: "dark" }, 4, 200).ok, true);
  assert.equal(queueApi.removeIfUnchanged(queue, "preferences", inFlight), false);
  assert.deepEqual(JSON.parse(JSON.stringify(queue.preferences)), {
    payload: { theme: "dark" },
    expectedVersion: 4,
    updatedAt: 200,
    conflict: false
  });
});

test("sync queue does not confuse a same-payload edit with an older timestamp/version", () => {
  const queueApi = loadQueue();
  const queue = Object.create(null);
  assert.equal(queueApi.enqueue(queue, "preferences", { theme: "light" }, 4, 100).ok, true);
  const inFlight = { ...queue.preferences };
  assert.equal(queueApi.enqueue(queue, "preferences", { theme: "light" }, 5, 200).ok, true);
  assert.equal(queueApi.removeIfUnchanged(queue, "preferences", inFlight), false);
  assert.equal(queue.preferences.expectedVersion, 5);
  assert.equal(queue.preferences.updatedAt, 200);
});

test("sync queue and cache enforce a byte budget before writing localStorage", () => {
  const queueApi = loadQueue();
  const oversized = { data: "x".repeat(queueApi.MAX_LOCAL_STORE_BYTES) };
  assert.equal(queueApi.writeCache(oversized), false);
  assert.equal(queueApi.write(oversized), false);
});
