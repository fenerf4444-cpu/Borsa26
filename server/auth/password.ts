import crypto from 'node:crypto';

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

function scryptPromise(
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(plainPassword: string): Promise<string> {
  if (!plainPassword || typeof plainPassword !== 'string') {
    throw new Error('Password must be a non-empty string');
  }
  const salt = crypto.randomBytes(16);
  const derived = await scryptPromise(plainPassword, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });

  return `scrypt$N=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
  if (!plainPassword || !storedHash || typeof plainPassword !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.trim().split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') {
    return false;
  }

  const paramMap = new Map<string, number>();
  for (const kv of parts[1].split(',')) {
    const [k, v] = kv.split('=');
    const num = Number(v);
    if (k && Number.isInteger(num) && num > 0) {
      paramMap.set(k, num);
    }
  }

  const N = paramMap.get('N') ?? SCRYPT_N;
  const r = paramMap.get('r') ?? SCRYPT_R;
  const p = paramMap.get('p') ?? SCRYPT_P;

  // Guard against unreasonable cost parameters
  if (N > 131072 || r > 16 || p > 4) {
    return false;
  }

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[2], 'base64');
    expected = Buffer.from(parts[3], 'base64');
  } catch {
    return false;
  }

  if (salt.length < 8 || expected.length < 16) {
    return false;
  }

  try {
    const derived = await scryptPromise(plainPassword, salt, expected.length, {
      N,
      r,
      p,
      maxmem: SCRYPT_MAXMEM,
    });

    if (derived.length !== expected.length) {
      return false;
    }
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function isWeakPassword(plainPassword: string): boolean {
  if (plainPassword.length < 10) return true;
  if (/^\d+$/.test(plainPassword)) return true;
  const hasLower = /[a-z]/.test(plainPassword);
  const hasUpper = /[A-Z]/.test(plainPassword);
  const hasDigit = /\d/.test(plainPassword);
  const score = Number(hasLower) + Number(hasUpper) + Number(hasDigit);
  return score < 2;
}
