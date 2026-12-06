import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";

/** URL-safe random token. 32 bytes → 43 characters, valid as a Telegram /start payload. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    // Compare against itself so timing does not reveal the length check.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

const SCRYPT = { N: 16384, r: 8, p: 1, keyLen: 64 } as const;

function scrypt(password: string, salt: Buffer, N: number, r: number, p: number, keyLen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password.normalize("NFKC"), salt, keyLen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

/** Format: scrypt$N$r$p$salt(base64)$hash(base64) */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keyLen);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nStr, rStr, pStr, saltB64, hashB64] = parts;
  const N = Number(nStr), r = Number(rStr), p = Number(pStr);
  if (![N, r, p].every(Number.isInteger) || N < 1024 || N > 1 << 20) return false;
  const expected = Buffer.from(hashB64, "base64");
  if (expected.length < 32) return false;
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), N, r, p, expected.length);
  return timingSafeEqual(actual, expected);
}

/** Password policy for admin accounts. Returns a Persian error or null. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "رمز عبور باید دست‌کم ۱۰ کاراکتر باشد.";
  if (password.length > 200) return "رمز عبور بیش از حد طولانی است.";
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return "رمز عبور باید شامل حرف و عدد باشد.";
  return null;
}
