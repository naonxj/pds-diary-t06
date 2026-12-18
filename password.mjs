import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const options = {
  N: 131072,
  r: 8,
  p: 1,
  maxmem: 192 * 1024 * 1024
};

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await deriveKey(password, salt, 64, options);

  return `scrypt$131072$8$1$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  if (
    typeof password !== 'string' ||
    typeof stored !== 'string' ||
    !/^scrypt\$131072\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(stored)
  ) {
    return false;
  }

  const [, , , , saltHex, hashHex] = stored.split('$');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await deriveKey(
    password, Buffer.from(saltHex, 'hex'), 64, options
  );

  return timingSafeEqual(actual, expected);
}
