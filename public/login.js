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

window.addEventListener('hashchange', () => setMode(window.location.hash.slice(1)));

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

async function start() {
    setMode(window.location.hash.slice(1));
    const error = new URLSearchParams(window.location.search).get('error');
    if (ERRORS[error]) $('message').textContent = ERRORS[error];
    const options = await (await fetch('/api/auth/options')).json();
    $('google').hidden = !options.google;
    $('to-signup').hidden = !(options.email && options.signup);
    $('to-forgot').hidden = !options.email;
}

start().catch(() => { $('message').textContent = 'Could not reach the server'; });
