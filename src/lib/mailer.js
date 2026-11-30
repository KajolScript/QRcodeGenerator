// All email goes through here, so the provider can be changed in one place.
const isLocal = (url) => {
    try {
        return ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
    } catch {
        return false;
    }
};

// Returns a send function, or null when email is not set up.
export function createMailer(env) {
    // Printing emails exposes sign-in links, so it only works for a local address.
    if (env.MAIL_MODE === 'console' && isLocal(env.APP_URL)) {
        return async ({ to, subject, text }) => console.log(`\n--- Email to ${to}: ${subject}\n${text}\n---`);
    }
    if (!env.BREVO_API_KEY || !env.MAIL_FROM) return null;
    return async ({ to, subject, text }) => {
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' },
            body: JSON.stringify({
                sender: { email: env.MAIL_FROM, name: 'QR Tracker' },
                to: [{ email: to }],
                subject,
                textContent: text,
            }),
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error(`Email provider returned ${response.status}`);
    };
}
