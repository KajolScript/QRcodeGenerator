import { createHmac, timingSafeEqual } from 'node:crypto';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

const COOKIE = 'session';
const LIFETIME_SECONDS = 7 * 24 * 60 * 60;

export const hmac = (secret, value) => createHmac('sha256', secret).update(value).digest('hex');

// Both inputs are hashed first, so the comparison takes the same time for any length.
export function safeEqual(a, b) {
    return timingSafeEqual(Buffer.from(hmac('compare', a)), Buffer.from(hmac('compare', b)));
}

export function authConfig(env) {
    const password = env.ADMIN_PASSWORD;
    const secret = env.SESSION_SECRET;
    if (!password || password.length < 12 || !secret || secret.length < 32) return null;
    return { password, secret };
}

// The password is part of the signature, so changing it ends existing sessions.
const sign = ({ password, secret }, expires) => hmac(secret, `session:${expires}:${password}`);

export function startSession(c, config) {
    const expires = Math.floor(Date.now() / 1000) + LIFETIME_SECONDS;
    setCookie(c, COOKIE, `${expires}.${sign(config, expires)}`, {
        httpOnly: true,
        secure: true,
        sameSite: 'Strict',
        path: '/',
        maxAge: LIFETIME_SECONDS,
    });
}

export function endSession(c) {
    deleteCookie(c, COOKIE, { path: '/', secure: true });
}

export function hasSession(c, config) {
    const [expires, signature] = (getCookie(c, COOKIE) ?? '').split('.');
    if (!expires || !signature || !(Number(expires) * 1000 > Date.now())) return false;
    return safeEqual(signature, sign(config, expires));
}
