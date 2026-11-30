export const SLUG = /^[a-z0-9]{4,32}$/;

export function parseEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim().toLowerCase();
    return email.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) ? email : null;
}

export function parseTitle(value) {
    if (typeof value !== 'string') return null;
    const title = value.trim();
    return title && title.length <= 100 ? title : null;
}

export function parseDestination(value) {
    if (typeof value !== 'string' || value.length > 2048) return null;
    try {
        const url = new URL(value.trim());
        const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
        return isWeb && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
}

export function parseId(value) {
    return /^[1-9]\d{0,14}$/.test(value) ? Number(value) : null;
}

export const FORM_MODES = ['off', 'optional', 'required'];

// Control characters are removed and runs of spaces collapsed.
const text = (value) =>
    typeof value === 'string' ? value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim() : '';

export function parseLead(form) {
    const name = text(form.name);
    const phone = text(form.phone);
    const email = text(form.email);
    if (!name || name.length > 100) return { error: 'Enter your name (up to 100 characters).' };
    if (!phone && !email) return { error: 'Enter a phone number or an email address.' };
    const digits = phone.replace(/\D/g, '').length;
    if (phone && (!/^\+?[\d ().-]{7,20}$/.test(phone) || digits < 7 || digits > 15)) {
        return { error: 'Enter a valid phone number.' };
    }
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        return { error: 'Enter a valid email address.' };
    }
    if (form.consent !== 'yes') return { error: 'Tick the consent box to send your details.' };
    return { lead: { name, phone: phone || null, email: email || null } };
}

export function parseTimeZone(value) {
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone: value || 'UTC' }).resolvedOptions().timeZone;
    } catch {
        return 'UTC';
    }
}
