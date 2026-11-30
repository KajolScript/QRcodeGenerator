// Google sign-in with the OpenID Connect authorization code flow and PKCE.
import { createHash } from 'node:crypto';

export const googleConfig = (env) =>
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.APP_URL
        ? {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            redirectUri: new URL('/api/auth/google/callback', env.APP_URL).href,
        }
        : null;

export function authorizationUrl(config, { state, nonce, verifier }) {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        prompt: 'select_account',
    }).toString();
    return url.href;
}

// The ID token comes straight from Google over TLS in exchange for our client secret,
// which OpenID Connect accepts in place of checking its signature. Its claims are checked.
export async function exchangeCode(config, { code, verifier, nonce }, fetcher = fetch) {
    const response = await fetcher('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            code,
            client_id: config.clientId,
            client_secret: config.clientSecret,
            redirect_uri: config.redirectUri,
            grant_type: 'authorization_code',
            code_verifier: verifier,
        }).toString(),
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Google token request returned ${response.status}`);
    const { id_token: idToken } = await response.json();
    const claims = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));

    const valid = ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)
        && claims.aud === config.clientId
        && claims.exp * 1000 > Date.now()
        && claims.nonce === nonce
        && claims.email_verified === true
        && typeof claims.sub === 'string'
        && typeof claims.email === 'string';
    if (!valid) throw new Error('Google sign-in details failed validation');

    const email = claims.email.toLowerCase();
    return {
        sub: claims.sub,
        email,
        name: String(claims.name || email.split('@')[0]).slice(0, 100),
        // Google is only the authority for its own addresses and Workspace domains.
        authoritative: email.endsWith('@gmail.com') || Boolean(claims.hd),
    };
}
