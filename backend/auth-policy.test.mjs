import test from "node:test";
import assert from "node:assert/strict";
import { isTrustedApproverSession } from "./auth-policy.mjs";

test("pairing approval requires the session's own bound device", () => {
  assert.equal(isTrustedApproverSession("device-a", "device-a"), true);
  assert.equal(isTrustedApproverSession("device-a", "device-b"), false);
});

test("unbound, missing, or malformed device identifiers cannot approve pairing", () => {
  assert.equal(isTrustedApproverSession(null, "device-a"), false);
  assert.equal(isTrustedApproverSession(undefined, "device-a"), false);
  assert.equal(isTrustedApproverSession("", ""), false);
  assert.equal(isTrustedApproverSession("device-a", ""), false);
  assert.equal(isTrustedApproverSession(123, "123"), false);
});
