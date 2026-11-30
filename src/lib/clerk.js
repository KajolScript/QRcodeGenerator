import { createClerkClient } from '@clerk/backend';

// A publishable key is "pk_test_" or "pk_live_" followed by the base64 of the host that
// serves Clerk's browser scripts. The host is checked because pages load scripts from it.
export function frontendHost(publishableKey) {
    const match = /^pk_(test|live)_([A-Za-z0-9+/=]+)$/.exec(publishableKey ?? '');
    if (!match) return null;
    const host = Buffer.from(match[2], 'base64').toString('utf8').replace(/\$$/, '');
    // Test instances are always on Clerk's own domain.
    const allowed = match[1] === 'test'
        ? /^[a-z0-9-]+\.clerk\.accounts\.dev$/
        : /^clerk\.[a-z0-9.-]+\.[a-z]{2,}$/;
    return allowed.test(host) ? host : null;
}

// Returns null unless Clerk is fully set up, so the other sign-in methods stay in use.
export function createClerk(env) {
    const host = frontendHost(env.CLERK_PUBLISHABLE_KEY);
    if (!host || !env.CLERK_SECRET_KEY || !env.APP_URL) return null;
    const client = createClerkClient({
        secretKey: env.CLERK_SECRET_KEY,
        publishableKey: env.CLERK_PUBLISHABLE_KEY,
        telemetry: { disabled: true },
    });
    const origin = new URL(env.APP_URL).origin;

    return {
        publishableKey: env.CLERK_PUBLISHABLE_KEY,
        host,
        // The Clerk user id for a request carrying a valid session token, or null.
        async verify(request) {
            const state = await client.authenticateRequest(request, { authorizedParties: [origin] });
            return state.isAuthenticated ? state.toAuth().userId : null;
        },
        // The user's verified primary email and name, or null if the email is not verified.
        async profile(userId) {
            const user = await client.users.getUser(userId);
            const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
            if (primary?.verification?.status !== 'verified') return null;
            const email = primary.emailAddress.toLowerCase();
            const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || email.split('@')[0];
            return { email, name: name.slice(0, 100) };
        },
        deleteUser: (userId) => client.users.deleteUser(userId),
    };
}
