import test from "node:test";
import assert from "node:assert/strict";
import { isTrustedApproverSession, canRegisterInitialDevice } from "./auth-policy.mjs";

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


test("initial device registration requires an unbound session and zero active devices", () => {
  assert.equal(canRegisterInitialDevice(null, 0), true);
  assert.equal(canRegisterInitialDevice(undefined, 0), true);
  assert.equal(canRegisterInitialDevice("trusted-device", 0), false);
  assert.equal(canRegisterInitialDevice(null, 1), false);
  assert.equal(canRegisterInitialDevice(null, -1), false);
  assert.equal(canRegisterInitialDevice(null, 0.5), false);
});
