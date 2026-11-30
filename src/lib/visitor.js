// "whatsapp/" at the start is WhatsApp's link previewer. In-app browsers start with "Mozilla".
const BOT = /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|^whatsapp\/|embedly|curl|wget|python-requests|headlesschrome/i;

const first = (ua, table, fallback) => table.find(([pattern]) => pattern.test(ua))?.[1] ?? fallback;

export const isBot = (ua) => !ua || BOT.test(ua);

// Order matters: many browsers also name Chrome and Safari in their user agent.
export function describeDevice(ua) {
    const isTablet = /ipad|tablet/i.test(ua) || (/android/i.test(ua) && !/mobi/i.test(ua));
    const isMobile = /mobi|iphone|ipod|android/i.test(ua);
    return {
        deviceType: isTablet ? 'Tablet' : isMobile ? 'Mobile' : 'Desktop',
        os: first(ua, [
            [/android/i, 'Android'],
            [/iphone|ipad|ipod/i, 'iOS'],
            [/windows/i, 'Windows'],
            [/mac os x|macintosh/i, 'macOS'],
            [/cros/i, 'ChromeOS'],
            [/linux/i, 'Linux'],
        ], 'Other'),
        browser: first(ua, [
            [/edg(e|a|ios)?\//i, 'Edge'],
            [/opr\/|opera/i, 'Opera'],
            [/samsungbrowser/i, 'Samsung Internet'],
            [/firefox|fxios/i, 'Firefox'],
            [/chrome|crios/i, 'Chrome'],
            [/safari/i, 'Safari'],
        ], 'Other'),
    };
}

// Vercel sets x-real-ip itself. Without it (local development) all visitors share one value.
export const clientIp = (c) => c.req.header('x-real-ip') ?? 'local';

export function location(c) {
    const country = c.req.header('x-vercel-ip-country') || null;
    let city = c.req.header('x-vercel-ip-city') || null;
    if (city) {
        try {
            city = decodeURIComponent(city);
        } catch {
            // Keep the raw value if it is not valid percent-encoding.
        }
    }
    return { country, city };
}
