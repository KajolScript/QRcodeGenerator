// Checks a saved QR design. Only known values are kept.
const DOTS = ['square', 'rounded', 'extra-rounded', 'dots', 'classy', 'classy-rounded'];
const CORNERS = ['square', 'extra-rounded', 'dot'];
const CORNER_DOTS = ['square', 'dot'];
const PLACEMENTS = ['center', 'corner', 'above', 'below'];
const LOGO_SHAPES = ['none', 'square', 'rounded', 'circle'];
const CODE_SHAPES = ['square', 'circle'];
const FRAMES = ['none', 'square', 'rounded', 'banner'];
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_LOGO_BYTES = 120 * 1024;

// The first bytes of each allowed image type. SVG is not allowed: it can carry scripts.
const SIGNATURES = {
    png: (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    webp: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};

function isLogo(value) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) return false;
    const bytes = Buffer.from(match[2], 'base64');
    return bytes.length <= MAX_LOGO_BYTES && SIGNATURES[match[1]](bytes);
}

function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Many phone cameras need a dark code on a light background.
const readable = (dark, light) =>
    luminance(dark) < luminance(light) && (luminance(light) + 0.05) / (luminance(dark) + 0.05) >= 4;

// Returns { design } or { error }.
export function parseDesign(value) {
    if (!value || typeof value !== 'object') return { error: 'Send a design.' };
    // Designs saved before placement existed have a centred logo on a rounded patch.
    const {
        color, eyeColor, background, dots, corners, cornerDots, logo = null, logoSize = 0.3,
        logoPlacement = 'center', logoShape = 'rounded', logoColor = null, codeShape = 'square', frame = 'none',
    } = value;
    if (!CODE_SHAPES.includes(codeShape) || !FRAMES.includes(frame)) {
        return { error: 'Choose a code shape and frame from the list.' };
    }
    if (!PLACEMENTS.includes(logoPlacement) || !LOGO_SHAPES.includes(logoShape)) {
        return { error: 'Choose a logo position and shape from the list.' };
    }
    // The colour behind the logo. Null means the same colour as the code's background.
    if (logoColor !== null && !(typeof logoColor === 'string' && COLOR.test(logoColor))) {
        return { error: 'Choose a valid logo background colour.' };
    }
    if (![color, eyeColor, background].every((c) => typeof c === 'string' && COLOR.test(c))) {
        return { error: 'Choose valid colours.' };
    }
    if (!DOTS.includes(dots) || !CORNERS.includes(corners) || !CORNER_DOTS.includes(cornerDots)) {
        return { error: 'Choose a style from the list.' };
    }
    if (!readable(color, background) || !readable(eyeColor, background)) {
        return { error: 'Use darker code colours on a lighter background, so phones can scan it.' };
    }
    if (logo !== null && (typeof logo !== 'string' || !isLogo(logo))) {
        return { error: 'The logo must be a PNG, JPEG or WebP image under 120 KB.' };
    }
    if (typeof logoSize !== 'number' || !(logoSize >= 0.15 && logoSize <= 0.4)) {
        return { error: 'Choose a logo size from the slider.' };
    }
    return {
        design: {
            color, eyeColor, background, dots, corners, cornerDots, logo, logoSize, logoPlacement, logoShape,
            logoColor, codeShape, frame,
        },
    };
}

export function readDesign(text) {
    try {
        return text ? JSON.parse(text) : null;
    } catch {
        return null;
    }
}
