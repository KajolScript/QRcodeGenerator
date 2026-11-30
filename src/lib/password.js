import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const OPTIONS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

export const isAcceptablePassword = (value) => typeof value === 'string' && value.length >= 12 && value.length <= 200;

export async function hashPassword(password) {
    const salt = randomBytes(16);
    const key = await derive(password, salt, KEY_LENGTH, OPTIONS);
    return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

// Used when there is no account, so a wrong email takes as long as a wrong password.
const DUMMY = `scrypt$${'A'.repeat(22)}$${'A'.repeat(43)}`;

export async function verifyPassword(password, stored) {
    const [, salt, expected] = (stored ?? DUMMY).split('$');
    const key = await derive(password, Buffer.from(salt, 'base64url'), KEY_LENGTH, OPTIONS);
    return timingSafeEqual(key, Buffer.from(expected, 'base64url')) && Boolean(stored);
}
