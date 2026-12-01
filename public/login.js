const $ = (id) => document.getElementById(id);

const MODES = {
    signin: { heading: 'Sign in', button: 'Sign in', path: '/api/auth/login' },
    signup: { heading: 'Create an account', button: 'Email me a link', path: '/api/auth/signup' },
    forgot: { heading: 'Reset your password', button: 'Email me a link', path: '/api/auth/forgot' },
};
const ERRORS = {
    google: 'Google sign-in did not work. Please try again.',
    unavailable: 'Google sign-in is not set up yet.',
    closed: 'New accounts are not open yet.',
    disabled: 'This account is disabled.',
    'use-password': 'Sign in with your email and password for this address.',
    limit: 'Too many attempts. Try again in 15 minutes.',
};
let mode = 'signin';
const isRegisterPage = () => document.body.dataset.mode === 'signup';

function setMode(next) {
    mode = MODES[next] ? next : 'signin';
    $('heading').textContent = MODES[mode].heading;
    $('submit').textContent = MODES[mode].button;
    $('name-row').hidden = mode !== 'signup';
    $('name').required = mode === 'signup';
    $('password-row').hidden = mode !== 'signin';
    $('password').required = mode === 'signin';
    $('message').textContent = '';
}

let usingClerk = false;
window.addEventListener('hashchange', () => {
    if (!usingClerk) setMode(window.location.hash.slice(1));
});

$('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('message').textContent = '';
    $('submit').disabled = true;
    const body = { email: $('email').value };
    if (mode === 'signin') body.password = $('password').value;
    if (mode === 'signup') body.name = $('name').value;
    try {
        const response = await fetch(MODES[mode].path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok && mode === 'signin') {
            window.location.href = 'dashboard.html';
            return;
        }
        $('message').textContent = data.message || data.error || 'Something went wrong';
    } catch {
        $('message').textContent = 'Could not reach the server';
    } finally {
        $('submit').disabled = false;
    }
});

function loadScript(src, attributes = {}) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        Object.assign(script, { src, async: false, crossOrigin: 'anonymous', onload: resolve });
        script.onerror = () => reject(new Error('Could not load sign-in'));
        for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
        document.head.append(script);
    });
}

// Fixed versions skip a redirect on every visit and let the browser keep the files.
// Change them on purpose, and test sign-in afterwards.
const CLERK_UI = '@clerk/ui@1.46.0/dist/ui.browser.js';
const CLERK_JS = '@clerk/clerk-js@6.48.1/dist/clerk.browser.js';
const CACHE = 'clerk-options';
const CLERK_HOST = /^([a-z0-9-]+\.clerk\.accounts\.dev|clerk\.[a-z0-9.-]+\.[a-z]{2,})$/;

// The public Clerk settings are remembered, so a repeat visit does not wait for the server.
function cachedClerk() {
    try {
        const saved = JSON.parse(window.localStorage.getItem(CACHE));
        return saved && CLERK_HOST.test(saved.host) ? saved : null;
    } catch {
        return null;
    }
}

function rememberClerk(clerk) {
    try {
        if (clerk) window.localStorage.setItem(CACHE, JSON.stringify(clerk));
        else window.localStorage.removeItem(CACHE);
    } catch {
        // Storage can be blocked. The page still works without it.
    }
}

function hideLoadingWhenReady() {
    const ready = () => {
        if (!$('clerk').querySelector('input, button')) return false;
        $('loading').hidden = true;
        return true;
    };
    if (ready()) return;
    const observer = new MutationObserver(() => ready() && observer.disconnect());
    observer.observe($('clerk'), { childList: true, subtree: true });
}

// Clerk shows the sign-in boxes. This app then starts its own session.
async function startClerk({ publishableKey, host }, signOut) {
    usingClerk = true;
    $('auth-form').hidden = true;
    $('switches').hidden = true;
    $('heading').hidden = true;
    $('clerk').hidden = false;
    $('clerk').closest('.panel').classList.add('clerk-panel');

    // Both download at the same time and still run in this order.
    await Promise.all([
        loadScript(`https://${host}/npm/${CLERK_UI}`),
        loadScript(`https://${host}/npm/${CLERK_JS}`, { 'data-clerk-publishable-key': publishableKey }),
    ]);
    await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor }, telemetry: false });

    if (signOut) {
        await window.Clerk.signOut();
        window.location.replace('login.html');
        return;
    }

    let exchanging = false;
    const exchange = async () => {
        if (exchanging || !window.Clerk.session) return;
        exchanging = true;
        $('loading').textContent = 'Signing you in…';
        $('loading').hidden = false;
        const response = await fetch('/api/auth/clerk', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${await window.Clerk.session.getToken()}`,
            },
            body: '{}',
        });
        if (response.ok) {
            window.location.replace('dashboard.html');
            return;
        }
        const data = await response.json().catch(() => ({}));
        $('loading').hidden = true;
        $('clerk').replaceChildren(signOutLink());
        $('heading').hidden = false;
        $('message').textContent = data.error || 'Could not sign in';
        $('auth-form').hidden = false;
        for (const el of $('auth-form').querySelectorAll('.field')) el.hidden = true;
    };

    if (window.Clerk.isSignedIn) {
        await exchange();
        return;
    }
    // Clerk moves between its own steps using the "#" part of the address, so these pages
    // must not use it. Sign-up has its own page, register.html.
    // Every path ends on login.html, which starts the app session and opens the dashboard.
    // Sign-in can turn into sign-up and back, so both directions are set.
    const urls = {
        signInUrl: '/login.html',
        signUpUrl: '/register.html',
        forceRedirectUrl: '/login.html',
        signUpForceRedirectUrl: '/login.html',
        signInForceRedirectUrl: '/login.html',
    };
    if (isRegisterPage()) window.Clerk.mountSignUp($('clerk'), urls);
    else window.Clerk.mountSignIn($('clerk'), urls);
    hideLoadingWhenReady();
    window.Clerk.addListener(() => exchange());
}

function signOutLink() {
    const link = document.createElement('a');
    link.href = 'login.html?signout=1';
    link.textContent = 'Use a different account';
    return link;
}

// Someone who still has a session here does not need to wait for Clerk at all.
async function skipIfSignedIn() {
    const response = await fetch('/api/settings').catch(() => null);
    if (response?.ok) window.location.replace('dashboard.html');
}

async function start() {
    const query = new URLSearchParams(window.location.search);
    const signOut = query.has('signout');
    if (!signOut && !query.has('error')) skipIfSignedIn();

    const fresh = fetch('/api/auth/options').then((response) => response.json());
    const saved = cachedClerk();
    if (saved) {
        // Use the remembered settings now, and check them in the background.
        fresh.then((options) => {
            rememberClerk(options.clerk);
            if (options.clerk?.publishableKey !== saved.publishableKey) window.location.reload();
        }).catch(() => {});
        try {
            await startClerk(saved, signOut);
        } catch (error) {
            rememberClerk(null);
            throw error;
        }
        return;
    }

    const options = await fresh;
    rememberClerk(options.clerk);
    if (options.clerk) {
        await startClerk(options.clerk, signOut);
        return;
    }
    $('loading').hidden = true;
    $('heading').hidden = false;
    $('auth-form').hidden = false;
    $('switches').hidden = false;
    setMode(isRegisterPage() ? 'signup' : window.location.hash.slice(1));
    // Without Clerk, say so plainly if sign-up cannot work.
    if (isRegisterPage() && !(options.email && options.signup)) {
        $('auth-form').hidden = true;
        if (!options.google) $('heading').textContent = 'Sign-up is not available right now';
    }
    const error = new URLSearchParams(window.location.search).get('error');
    if (ERRORS[error]) $('message').textContent = ERRORS[error];
    $('google').hidden = !options.google;
    $('to-signup').hidden = !(options.email && options.signup);
    $('to-forgot').hidden = !options.email;
}

start().catch(() => {
    $('loading').textContent = 'Sign-in could not load. Check your connection and refresh the page.';
    $('loading').hidden = false;
});
