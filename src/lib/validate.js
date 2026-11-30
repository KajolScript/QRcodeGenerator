export const SLUG = /^[a-z0-9]{4,32}$/;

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

export function parseTimeZone(value) {
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone: value || 'UTC' }).resolvedOptions().timeZone;
    } catch {
        return 'UTC';
    }
}
