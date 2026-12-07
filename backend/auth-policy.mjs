// A device approval must be authorized by a session already bound to that device.
export function isTrustedApproverSession(sessionDeviceId, requestedDeviceId) {
  return typeof sessionDeviceId === "string" &&
    typeof requestedDeviceId === "string" &&
    sessionDeviceId.length > 0 &&
    sessionDeviceId === requestedDeviceId;
}

export function canRegisterInitialDevice(sessionDeviceId, activeDeviceCount) {
  return (sessionDeviceId === null || sessionDeviceId === undefined) &&
    Number.isSafeInteger(activeDeviceCount) && activeDeviceCount === 0;
}
