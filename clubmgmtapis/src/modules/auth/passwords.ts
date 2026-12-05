import { hash, verify } from "@node-rs/argon2";

// OWASP-recommended argon2id parameters (19 MiB memory, 2 iterations, 1 lane).
// @node-rs/argon2 uses argon2id by default; the unit test asserts the "$argon2id$" prefix.
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const COMMON = new Set([
  "password",
  "password1",
  "password123",
  "passw0rd",
  "12345678",
  "123456789",
  "1234567890",
  "11111111",
  "00000000",
  "qwerty123",
  "qwertyuiop",
  "iloveyou",
  "admin123",
  "administrator",
  "welcome1",
  "welcome123",
  "letmein1",
  "abc12345",
  "abcd1234",
  "1q2w3e4r",
  "sunshine",
  "princess",
  "football",
  "baseball",
  "superman",
  "trustno1",
  "snooker1",
  "snooker123",
  "billiards",
  "changeme",
  "india123",
  "asdfghjk",
  "zaq12wsx",
  "monkey123",
  "dragon123",
]);

/** Returns a human-readable reason the password is not allowed, or null if it is fine. */
export function passwordProblem(password: string, username?: string): string | null {
  if (password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters`;
  if (password.length > PASSWORD_MAX) return `Password must be at most ${PASSWORD_MAX} characters`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return "This password is too common";
  if (new Set(password).size < 4) return "This password is too simple";
  if (username && lower.includes(username.toLowerCase()))
    return "Password must not contain the username";
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;
/** Verifies against a throwaway hash so unknown usernames take as long as known ones. */
export async function burnVerifyTime(password: string): Promise<void> {
  dummyHash ??= hashPassword("dummy-password-for-timing");
  await verifyPassword(await dummyHash, password);
}
