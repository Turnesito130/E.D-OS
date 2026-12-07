const MAX_CURSOR_LENGTH = 1024;
const ITEM_KEY_PATTERN = /^[a-zA-Z0-9._-]{1,100}$/;

export function encodeSyncCursor(item) {
  if (!item || typeof item.item_key !== "string" || !ITEM_KEY_PATTERN.test(item.item_key)) {
    throw new TypeError("Elemento de sincronización no válido.");
  }
  const timestamp = new Date(item.updated_at);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new TypeError("Fecha de sincronización no válida.");
  }
  return Buffer.from(JSON.stringify([timestamp.toISOString(), item.item_key]), "utf8").toString("base64url");
}

export function decodeSyncCursor(cursor) {
  if (typeof cursor !== "string" || cursor.length < 1 || cursor.length > MAX_CURSOR_LENGTH ||
      !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new TypeError("Cursor de sincronización no válido.");
  }
  let decoded;
  try {
    decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new TypeError("Cursor de sincronización no válido.");
  }
  if (!Array.isArray(decoded) || decoded.length !== 2 ||
      typeof decoded[0] !== "string" || typeof decoded[1] !== "string" ||
      !ITEM_KEY_PATTERN.test(decoded[1])) {
    throw new TypeError("Cursor de sincronización no válido.");
  }
  const timestamp = new Date(decoded[0]);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== decoded[0]) {
    throw new TypeError("Cursor de sincronización no válido.");
  }
  return { updatedAt: timestamp.toISOString(), itemKey: decoded[1] };
}

export function parseSyncLimit(raw) {
  if (raw === null) return 100;
  if (!/^[0-9]{1,3}$/.test(raw)) throw new TypeError("Límite de sincronización no válido.");
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    throw new TypeError("El límite debe estar entre 1 y 500.");
  }
  return value;
}
