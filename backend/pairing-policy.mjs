export const PAIRING_MAX_CODE_ATTEMPTS = 5;

export function nextPairingFailure(currentAttempts) {
  if (!Number.isSafeInteger(currentAttempts) ||
      currentAttempts < 0 ||
      currentAttempts >= PAIRING_MAX_CODE_ATTEMPTS) return null;
  const attempts = currentAttempts + 1;
  return { attempts, locked: attempts >= PAIRING_MAX_CODE_ATTEMPTS };
}
