import { randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

/**
 * Password hashing with scrypt from the standard library (memory-hard, no native build). The stored record is
 * self-describing (`scrypt$N$r$p$salt$hash`, base64url), so parameters can change without breaking old hashes.
 */

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** N = 2^15 costs ~32 MB per hash; `maxmem` is raised above Node's 32 MB default to allow it. */
const N = 32768;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;
const MAXMEM = 192 * 1024 * 1024;
const PREFIX = 'scrypt';

const derive = (password: string, salt: Buffer, n: number, r: number, p: number) =>
  scryptAsync(password.normalize('NFKC'), salt, KEY_LEN, { N: n, r, p, maxmem: MAXMEM });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const hash = await derive(password, salt, N, R, P);
  return [PREFIX, N, R, P, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/** A fixed, valid record to verify against when there is no user, so a miss costs the same time as a hit. */
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'));

/**
 * False for anything that does not verify: a wrong password, a malformed record, or `null` (no password set).
 * Always runs the KDF, including for `null`, so the timing does not reveal whether the account exists. Never throws.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const record = stored ?? (await DUMMY_HASH);
  const parts = record.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) return false;

  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const params = [Number(n), Number(r), Number(p)] as const;
  if (params.some((v) => !Number.isInteger(v) || v <= 0)) return false;

  try {
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    if (salt.length === 0 || expected.length !== KEY_LEN) return false;
    const actual = await derive(password, salt, ...params);
    return timingSafeEqual(actual, expected) && stored !== null;
  } catch {
    return false;
  }
}
