import test from "node:test";
import assert from "node:assert/strict";
import { decodeSyncCursor, encodeSyncCursor, parseSyncLimit } from "./sync-core.mjs";

test("sync cursor round-trips item key and stable snapshot timestamp", () => {
  const item = { item_key: "settings.theme", updated_at: "2026-12-07T10:30:00.123456Z" };
  const snapshotAt = "2026-12-07T10:31:00.654321Z";
  assert.deepEqual(decodeSyncCursor(encodeSyncCursor(item, snapshotAt)), {
    updatedAt: "2026-12-07T10:30:00.123456Z",
    itemKey: "settings.theme",
    snapshotAt
  });
});

test("sync cursor rejects malformed, oversized and invalid values", () => {
  for (const cursor of ["", "not-base64!", "e30", "W10", "WyJub3QtYS1kYXRlIiwieCJd", "a".repeat(1025)]) {
    assert.throws(() => decodeSyncCursor(cursor), TypeError);
  }
  assert.throws(() => encodeSyncCursor({ item_key: "bad key", updated_at: new Date() }, "2026-12-07T10:30:00.123456Z"), TypeError);
  assert.throws(() => encodeSyncCursor({ item_key: "ok", updated_at: "2026-12-07T10:30:00.123456Z" }, "not-a-date"), TypeError);
});

test("sync page size defaults to 100 and is bounded", () => {
  assert.equal(parseSyncLimit(null), 100);
  assert.equal(parseSyncLimit("1"), 1);
  assert.equal(parseSyncLimit("500"), 500);
  for (const value of ["0", "501", "-1", "1.5", "abc", "1000"]) {
    assert.throws(() => parseSyncLimit(value), TypeError);
  }
});
