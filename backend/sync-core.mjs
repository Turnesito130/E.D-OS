const MAX_CURSOR_LENGTH = 1024;
const ITEM_KEY_PATTERN = /^[a-zA-Z0-9._-]{1,100}$/;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function encodeSyncCursor(item, snapshotAt) {
  if (!item || typeof item.item_key !== "string" || !ITEM_KEY_PATTERN.test(item.item_key)) {
    throw new TypeError("Elemento de sincronización no válido.");
  }
  const timestamp = item.updated_at;
  if (typeof timestamp !== "string" || !TIMESTAMP_PATTERN.test(timestamp) ||
      !Number.isFinite(Date.parse(timestamp))) {
    throw new TypeError("Fecha de sincronización no válida.");
  }
  if (typeof snapshotAt !== "string" || !TIMESTAMP_PATTERN.test(snapshotAt) || !Number.isFinite(Date.parse(snapshotAt))) {
    throw new TypeError("Fecha de snapshot no válida.");
  }
  return Buffer.from(JSON.stringify([timestamp, item.item_key, snapshotAt]), "utf8").toString("base64url");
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
  if (!Array.isArray(decoded) || decoded.length !== 3 ||
      typeof decoded[0] !== "string" || typeof decoded[1] !== "string" ||
      typeof decoded[2] !== "string" || !ITEM_KEY_PATTERN.test(decoded[1])) {
    throw new TypeError("Cursor de sincronización no válido.");
  }
  if (!TIMESTAMP_PATTERN.test(decoded[0]) || !Number.isFinite(Date.parse(decoded[0]))) {
    throw new TypeError("Cursor de sincronización no válido.");
  }
  if (!TIMESTAMP_PATTERN.test(decoded[2]) || !Number.isFinite(Date.parse(decoded[2]))) {
    throw new TypeError("Snapshot de sincronización no válido.");
  }
  return { updatedAt: decoded[0], itemKey: decoded[1], snapshotAt: decoded[2] };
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
