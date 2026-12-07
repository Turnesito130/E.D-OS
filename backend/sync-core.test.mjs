import test from "node:test";
import assert from "node:assert/strict";
import { decodeSyncCursor, encodeSyncCursor, parseSyncLimit } from "./sync-core.mjs";

test("sync cursor round-trips timestamp and item key", () => {
  const item = { item_key: "settings.theme", updated_at: new Date("2026-12-07T10:30:00.000Z") };
  assert.deepEqual(decodeSyncCursor(encodeSyncCursor(item)), {
    updatedAt: "2026-12-07T10:30:00.000Z",
    itemKey: "settings.theme"
  });
});

test("sync cursor rejects malformed, oversized and invalid values", () => {
  for (const cursor of ["", "not-base64!", "e30", "W10", "WyJub3QtYS1kYXRlIiwieCJd", "a".repeat(1025)]) {
    assert.throws(() => decodeSyncCursor(cursor), TypeError);
  }
  assert.throws(() => encodeSyncCursor({ item_key: "bad key", updated_at: new Date() }), TypeError);
});

test("sync page size defaults to 100 and is bounded", () => {
  assert.equal(parseSyncLimit(null), 100);
  assert.equal(parseSyncLimit("1"), 1);
  assert.equal(parseSyncLimit("500"), 500);
  for (const value of ["0", "501", "-1", "1.5", "abc", "1000"]) {
    assert.throws(() => parseSyncLimit(value), TypeError);
  }
});
