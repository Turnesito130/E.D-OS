import test from "node:test";
import assert from "node:assert/strict";
import { nextPairingFailure, PAIRING_MAX_CODE_ATTEMPTS } from "./pairing-policy.mjs";

test("pairing code failures increment until the fifth attempt locks the request", () => {
  assert.deepEqual(nextPairingFailure(0), { attempts: 1, locked: false });
  assert.deepEqual(nextPairingFailure(3), { attempts: 4, locked: false });
  assert.deepEqual(nextPairingFailure(4), { attempts: 5, locked: true });
  assert.equal(PAIRING_MAX_CODE_ATTEMPTS, 5);
});

test("pairing failure counter rejects invalid or already locked states", () => {
  for (const value of [-1, 5, 6, 1.5, "2", null, undefined]) {
    assert.equal(nextPairingFailure(value), null);
  }
});
