/**
 * Telegram callback_data is limited to 64 bytes, so UUIDs are packed into
 * 22-character base64url strings. Decoded ids are always re-authorised
 * against the database; packing is for size, not secrecy.
 */
export function packId(uuid: string): string {
  return Buffer.from(uuid.replace(/-/g, ""), "hex").toString("base64url");
}

export function unpackId(packed: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(packed)) return null;
  const hex = Buffer.from(packed, "base64url").toString("hex");
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Builds callback data and refuses anything over Telegram's limit. */
export function cb(...parts: (string | number)[]): string {
  const data = parts.join(":");
  if (Buffer.byteLength(data, "utf8") > 64) throw new Error(`callback_data too long: ${data}`);
  return data;
}
