// The QR designer on the dashboard. The qr-code-styling library draws the code, and
// this file places the logo, removes its background and checks that the result scans.
(() => {
    const $ = (id) => document.getElementById(id);
    const PLAIN = {
        color: '#000000', eyeColor: '#000000', background: '#ffffff',
        dots: 'square', corners: 'square', cornerDots: 'square',
        logo: null, logoSize: 0.3, logoPlacement: 'center', logoShape: 'rounded',
        logoColor: null, codeShape: 'square', frame: 'none',
    };
    const PRESETS = {
        Classic: PLAIN,
        Indigo: { color: '#312e81', eyeColor: '#4338ca', background: '#ffffff', dots: 'rounded', corners: 'extra-rounded', cornerDots: 'dot' },
        Forest: { color: '#14532d', eyeColor: '#166534', background: '#f0fdf4', dots: 'extra-rounded', corners: 'extra-rounded', cornerDots: 'dot' },
        Sunset: { color: '#7c2d12', eyeColor: '#9f1239', background: '#fff7ed', dots: 'classy-rounded', corners: 'extra-rounded', cornerDots: 'square' },
    };
    // A preset changes only these. The logo and where it sits stay as chosen.
    const STYLE_KEYS = ['color', 'eyeColor', 'background', 'dots', 'corners', 'cornerDots'];
    const FIELDS = {
        color: 'design-color', eyeColor: 'design-eye', background: 'design-background',
        dots: 'design-dots', corners: 'design-corners', cornerDots: 'design-corner-dots',
        logoSize: 'design-logo-size', logoPlacement: 'design-logo-placement',
        codeShape: 'design-code-shape', frame: 'design-frame',
    };
    // Only the centre draws over the code. A logo inside a corner often stopped codes from
    // scanning, so "corner" places it under the code, on the right.
    const insideCode = (d) => d.logoPlacement === 'center';

    let design = { ...PLAIN };
    let original = null; // The logo before any background removal.
    let patchShape = 'rounded'; // Remembered while the logo has no background.
    let clearedShape = null; // Set when removing the background also removed the patch.
    const DEFAULT_LOGO_COLOR = '#fde68a';
    let url = '';
    let linkId = null;
    let name = 'QR_Code';
    let renderNumber = 0;
    let scans = true;

    const say = (text) => { $('design-message').textContent = text; };

    const loadImage = (src) => new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('That image could not be opened.'));
        image.src = src;
    });

    async function baseCode(size, type, design) {
        const code = new window.QRCodeStyling({
            width: size,
            height: size,
            type,
            shape: design.codeShape, // "circle" surrounds the code with extra dots.
            data: url,
            margin: Math.round(size * 0.05), // A clear border helps cameras find the code.
            // The highest error correction lets the code survive a logo drawn over it.
            qrOptions: { errorCorrectionLevel: design.logo && insideCode(design) ? 'H' : 'Q' },
            dotsOptions: { type: design.dots, color: design.color },
            cornersSquareOptions: { type: design.corners, color: design.eyeColor },
            cornersDotOptions: { type: design.cornerDots, color: design.eyeColor },
            backgroundOptions: { color: design.background },
        });
        return code.getRawData(type === 'svg' ? 'svg' : 'png');
    }

    // Works out where the logo and its backing patch go, for a code "size" pixels wide.
    function layout(size, logo, design) {
        const margin = Math.round(size * 0.05);
        const area = size - margin * 2;
        const ratio = logo.width / logo.height;
        const fit = (maxW, maxH) => (ratio > maxW / maxH
            ? { w: maxW, h: maxW / ratio }
            : { w: maxH * ratio, h: maxH });

        if (!insideCode(design)) {
            const tall = size * design.logoSize * 0.6;
            const own = Boolean(design.logoColor) && design.logoShape !== 'none';
            let box = fit(size * 0.7, tall);
            let backing = box;
            if (own && design.logoShape === 'circle') {
                // The logo's corners must stay inside the circle.
                const h = (tall * 0.92) / Math.hypot(1, ratio);
                box = { w: h * ratio, h };
                backing = { w: tall, h: tall };
            } else if (own) {
                const pad = tall * 0.1;
                box = fit(size * 0.7 - pad * 2, tall - pad * 2);
                backing = { w: box.w + pad * 2, h: box.h + pad * 2 };
            }
            const band = Math.round(backing.h + margin);
            const above = design.logoPlacement === 'above';
            const bandTop = above ? 0 : size;
            const right = design.logoPlacement === 'corner';
            const x = right ? size - margin - backing.w : (size - backing.w) / 2;
            const y = bandTop + (above ? margin * 0.75 : margin * 0.25);
            return {
                height: size + band,
                codeY: above ? band : 0,
                image: { x: x + (backing.w - box.w) / 2, y: y + (backing.h - box.h) / 2, ...box },
                patch: own ? { x, y, ...backing } : null,
            };
        }

        // In a circle the real code is smaller, so the logo shrinks with it.
        const side = area * design.logoSize * (design.codeShape === 'circle' ? 0.7 : 1);
        const x = (size - side) / 2;
        const y = x;
        // A circle needs more inner space, so the logo's corners stay inside it.
        const inner = side * (design.logoShape === 'circle' ? 0.7 : 0.88);
        const box = fit(inner, inner);
        return {
            height: size,
            codeY: 0,
            image: { x: x + (side - box.w) / 2, y: y + (side - box.h) / 2, ...box },
            patch: design.logoShape === 'none' ? null : { x, y, w: side, h: side },
        };
    }

    const radiusFor = (side, shape) => ({ square: 0, rounded: side * 0.18, circle: side / 2 })[shape];

    // A frame goes around everything else, so it never covers the code.
    function framing(size, height, frame) {
        if (frame === 'none') return { width: size, height, x: 0, y: 0, border: null, banner: null };
        const pad = Math.round(size * 0.05);
        const line = Math.round(size * 0.018);
        const bannerHeight = frame === 'banner' ? Math.round(size * 0.15) : 0;
        const width = size + pad * 2;
        const total = height + pad * 2 + bannerHeight;
        return {
            width,
            height: total,
            x: pad,
            y: pad,
            border: {
                x: line / 2, y: line / 2, width: width - line, height: total - line, line,
                radius: frame === 'square' ? 0 : size * 0.07,
            },
            banner: bannerHeight ? {
                x: pad, y: pad + height, width: size, height: bannerHeight - pad * 0.4,
                radius: size * 0.03, fontSize: Math.round(size * 0.07),
            } : null,
        };
    }
    const BANNER_TEXT = 'SCAN ME';

    async function drawPlain(size, design) {
        const blob = await baseCode(size, 'canvas', design);
        const address = URL.createObjectURL(blob);
        const code = await loadImage(address).finally(() => URL.revokeObjectURL(address));
        const logo = design.logo ? await loadImage(design.logo) : null;
        const plan = logo ? layout(size, logo, design) : { height: size, codeY: 0 };

        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = plan.height;
        const context = canvas.getContext('2d');
        context.fillStyle = design.background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(code, 0, plan.codeY, size, size);
        if (logo) {
            if (plan.patch) {
                const { x, y, w, h } = plan.patch;
                context.fillStyle = design.logoColor || design.background;
                context.beginPath();
                context.roundRect(x, y, w, h, radiusFor(Math.min(w, h), design.logoShape));
                context.fill();
            }
            context.imageSmoothingQuality = 'high';
            context.drawImage(logo, plan.image.x, plan.image.y, plan.image.w, plan.image.h);
        }
        return canvas;
    }

    async function drawCanvas(size, chosen = design) {
        const inner = await drawPlain(size, chosen);
        const outer = framing(size, inner.height, chosen.frame);
        if (!outer.border) return inner;

        const canvas = document.createElement('canvas');
        canvas.width = outer.width;
        canvas.height = outer.height;
        const context = canvas.getContext('2d');
        context.fillStyle = chosen.background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(inner, outer.x, outer.y);
        const { border, banner } = outer;
        context.strokeStyle = chosen.eyeColor;
        context.lineWidth = border.line;
        context.beginPath();
        context.roundRect(border.x, border.y, border.width, border.height, border.radius);
        context.stroke();
        if (banner) {
            context.fillStyle = chosen.eyeColor;
            context.beginPath();
            context.roundRect(banner.x, banner.y, banner.width, banner.height, banner.radius);
            context.fill();
            context.fillStyle = chosen.background;
            context.font = `bold ${banner.fontSize}px Arial, sans-serif`;
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            context.fillText(BANNER_TEXT, banner.x + banner.width / 2, banner.y + banner.height / 2);
        }
        return canvas;
    }

    async function drawSvg(size, design) {
        const text = await (await baseCode(size, 'svg', design)).text();
        const code = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
        const logo = design.logo ? await loadImage(design.logo) : null;
        const plan = logo ? layout(size, logo, design) : { height: size, codeY: 0 };

        const namespace = 'http://www.w3.org/2000/svg';
        const make = (tag, attributes) => {
            const element = document.createElementNS(namespace, tag);
            for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
            return element;
        };
        const svg = make('svg', { width: size, height: plan.height, viewBox: `0 0 ${size} ${plan.height}` });
        svg.append(make('rect', { width: size, height: plan.height, fill: design.background }));
        code.setAttribute('x', 0);
        code.setAttribute('y', plan.codeY);
        svg.append(code);
        if (logo) {
            if (plan.patch) {
                const { x, y, w, h } = plan.patch;
                const rx = radiusFor(Math.min(w, h), design.logoShape);
                svg.append(make('rect', { x, y, width: w, height: h, rx, fill: design.logoColor || design.background }));
            }
            const { x, y, w, h } = plan.image;
            svg.append(make('image', { x, y, width: w, height: h, href: design.logo }));
        }
        const outer = framing(size, plan.height, design.frame);
        let root = svg;
        if (outer.border) {
            root = make('svg', { width: outer.width, height: outer.height, viewBox: `0 0 ${outer.width} ${outer.height}` });
            root.append(make('rect', { width: outer.width, height: outer.height, fill: design.background }));
            svg.setAttribute('x', outer.x);
            svg.setAttribute('y', outer.y);
            root.append(svg);
            const { border, banner } = outer;
            root.append(make('rect', {
                x: border.x, y: border.y, width: border.width, height: border.height, rx: border.radius,
                fill: 'none', stroke: design.eyeColor, 'stroke-width': border.line,
            }));
            if (banner) {
                root.append(make('rect', {
                    x: banner.x, y: banner.y, width: banner.width, height: banner.height, rx: banner.radius,
                    fill: design.eyeColor,
                }));
                const label = make('text', {
                    x: banner.x + banner.width / 2, y: banner.y + banner.height / 2,
                    fill: design.background, 'font-family': 'Arial, sans-serif', 'font-weight': 'bold',
                    'font-size': banner.fontSize, 'text-anchor': 'middle', 'dominant-baseline': 'central',
                });
                label.textContent = BANNER_TEXT;
                root.append(label);
            }
        }
        return new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' });
    }

    // Reads the finished picture the way a camera would, at a smaller size too.
    function canBeRead(canvas) {
        if (!window.jsQR) return null;
        return [canvas.width, 400].every((width) => {
            const copy = document.createElement('canvas');
            copy.width = width;
            copy.height = Math.round((canvas.height * width) / canvas.width);
            const context = copy.getContext('2d');
            context.drawImage(canvas, 0, 0, copy.width, copy.height);
            const pixels = context.getImageData(0, 0, copy.width, copy.height);
            return window.jsQR(pixels.data, copy.width, copy.height)?.data === url;
        });
    }

    function showCheck(result) {
        const box = $('scan-check');
        scans = result !== false;
        box.className = `scan-check ${result === false ? 'bad' : 'good'}`;
        box.hidden = result === null;
        box.textContent = result === false
            ? 'This design may not scan. Make the logo smaller, move it, or use stronger colours.'
            : 'Passed the scan check. Still test it with your phone.';
    }

    const logoBackgroundMode = (d) => {
        if (d.logoShape === 'none') return 'none';
        return d.logoColor ? 'custom' : 'match';
    };

    function setLogoBackground(mode) {
        if (design.logoShape !== 'none') patchShape = design.logoShape;
        design.logoShape = mode === 'none' ? 'none' : patchShape;
        design.logoColor = mode === 'custom' ? $('design-logo-color').value : null;
    }

    // Puts back the patch that removing the background took away.
    function restorePatch() {
        if (clearedShape && design.logoShape === 'none') design.logoShape = clearedShape;
        clearedShape = null;
    }

    async function render() {
        const mine = ++renderNumber;
        const hasLogo = Boolean(design.logo);
        $('remove-logo').hidden = !hasLogo;
        $('logo-controls').hidden = !hasLogo;
        const mode = logoBackgroundMode(design);
        $('design-logo-bg').value = mode;
        $('logo-color-label').hidden = mode !== 'custom';
        $('logo-shape-label').hidden = !(mode === 'custom' || (mode === 'match' && insideCode(design)));
        if (design.logoShape !== 'none') $('design-logo-shape').value = design.logoShape;
        $('design-logo-color').value = design.logoColor || DEFAULT_LOGO_COLOR;
        if (hasLogo) $('logo-preview').src = design.logo;
        $('logo-preview').style.background = design.logoColor && design.logoShape !== 'none' ? design.logoColor : '';
        if (!window.QRCodeStyling) {
            $('qr-image').textContent = 'The QR library did not load. Reload the page.';
            return;
        }
        try {
            const canvas = await drawCanvas(600);
            if (mine !== renderNumber) return; // A newer change is already being drawn.
            $('qr-image').replaceChildren(canvas);
            showCheck(canBeRead(canvas));
        } catch (error) {
            say(error.message || 'The preview could not be drawn.');
        }
    }

    // Makes the picture small enough to save.
    function encode(source) {
        for (const max of [320, 240, 180, 128]) {
            const scale = Math.min(1, max / Math.max(source.width, source.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(source.width * scale));
            canvas.height = Math.max(1, Math.round(source.height * scale));
            canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
            const data = canvas.toDataURL('image/png');
            if (data.length < 150000) return data;
        }
        throw new Error('That image is too detailed. Try a simpler logo.');
    }

    // The main colours around the outside of the visible picture. Looking there, and not
    // at the image corners, also works for logos with see-through corners or a clear margin.
    function outlineColours(data, width, height) {
        const solid = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] > 200;
        const groups = new Map();
        let total = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (!solid(x, y)) continue;
                if (solid(x + 1, y) && solid(x - 1, y) && solid(x, y + 1) && solid(x, y - 1)) continue;
                const i = (y * width + x) * 4;
                const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
                const group = groups.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
                group.count++;
                group.r += data[i];
                group.g += data[i + 1];
                group.b += data[i + 2];
                groups.set(key, group);
                total++;
            }
        }
        return [...groups.values()]
            .sort((a, b) => b.count - a.count)
            .filter((group, index) => index === 0 || group.count >= total * 0.15)
            .map(({ count, r, g, b }) => [r / count, g / count, b / count]);
    }

    // True for shapes such as loose text or icons that already sit on a see-through
    // background: unlike a box or badge, they leave much of their own area empty.
    function isLooseShape(data, width, height) {
        let solid = 0, left = width, top = height, right = -1, bottom = -1;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (data[(y * width + x) * 4 + 3] <= 200) continue;
                solid++;
                left = Math.min(left, x); right = Math.max(right, x);
                top = Math.min(top, y); bottom = Math.max(bottom, y);
            }
        }
        return solid < (right - left + 1) * (bottom - top + 1) * 0.6;
    }

    const ALREADY_CLEAR = 'This logo already has a see-through background, so there is nothing to remove.';

    // Makes the background colour see-through, working in from the outside.
    // This suits logos on a plain background, not photographs.
    function removeBackground(image, tolerance, insideToo) {
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const picture = context.getImageData(0, 0, canvas.width, canvas.height);
        const { data, width, height } = picture;

        let seeThrough = 0;
        let visible = 0;
        for (let i = 3; i < data.length; i += 4) {
            if (data[i] < 40) seeThrough++;
            else if (data[i] > 200) visible++;
        }
        const hasClearAreas = seeThrough > width * height * 0.01;
        if (hasClearAreas && isLooseShape(data, width, height)) throw new Error(ALREADY_CLEAR);

        const colours = outlineColours(data, width, height);
        const matches = (i) => colours.some(([r, g, b]) =>
            Math.hypot(data[i] - r, data[i + 1] - g, data[i + 2] - b) <= tolerance);
        const removable = (p) => data[p * 4 + 3] < 40 || matches(p * 4);

        const gone = new Uint8Array(width * height);
        if (insideToo) {
            for (let p = 0; p < width * height; p++) if (removable(p)) gone[p] = 1;
        } else {
            const queue = [];
            const visit = (x, y) => {
                if (x < 0 || y < 0 || x >= width || y >= height) return;
                const p = y * width + x;
                if (gone[p] || !removable(p)) return;
                gone[p] = 1;
                queue.push(p);
            };
            for (let x = 0; x < width; x++) { visit(x, 0); visit(x, height - 1); }
            for (let y = 0; y < height; y++) { visit(0, y); visit(width - 1, y); }
            while (queue.length) {
                const p = queue.pop();
                const x = p % width;
                const y = (p - x) / width;
                visit(x + 1, y); visit(x - 1, y); visit(x, y + 1); visit(x, y - 1);
            }
        }

        let removed = 0, kept = 0, left = width, top = height, right = -1, bottom = -1;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const p = y * width + x;
                if (gone[p]) {
                    if (data[p * 4 + 3] > 200) removed++;
                    data[p * 4 + 3] = 0;
                } else if (data[p * 4 + 3] > 20) {
                    if (data[p * 4 + 3] > 200) kept++;
                    left = Math.min(left, x); right = Math.max(right, x);
                    top = Math.min(top, y); bottom = Math.max(bottom, y);
                }
            }
        }
        if (kept < visible * 0.01) {
            throw new Error(hasClearAreas ? ALREADY_CLEAR : 'That removes the whole logo. Lower the strength.');
        }
        if (!removed) throw new Error('No background was found. Try a higher removal strength.');
        context.putImageData(picture, 0, 0);

        // Trim the empty border, so the logo fills the size you choose.
        const trimmed = document.createElement('canvas');
        trimmed.width = right - left + 1;
        trimmed.height = bottom - top + 1;
        trimmed.getContext('2d').drawImage(canvas, left, top, trimmed.width, trimmed.height,
            0, 0, trimmed.width, trimmed.height);
        return trimmed;
    }

    async function applyBackground() {
        const on = $('design-remove-bg').checked;
        $('bg-options').hidden = !on;
        $('bg-message').textContent = '';
        if (!original) return;
        const source = original;
        try {
            const result = on
                ? encode(removeBackground(await loadImage(source),
                    Number($('design-bg-strength').value), $('design-bg-inside').checked))
                : source;
            if (source !== original) return; // Another logo was chosen meanwhile.
            design.logo = result;
            if (!on) {
                restorePatch();
            } else if (logoBackgroundMode(design) === 'match' && insideCode(design)) {
                clearedShape = design.logoShape;
                patchShape = design.logoShape;
                design.logoShape = 'none';
            }
            if (on) $('bg-message').textContent = 'Background removed. To add your own, change "Logo background" above.';
        } catch (error) {
            if (source !== original) return;
            design.logo = source; // Keep the logo as it was and say why.
            restorePatch();
            $('bg-message').textContent = error.message;
        }
        say('Not saved yet.');
        render();
    }

    function resetBackgroundControls() {
        $('design-remove-bg').checked = false;
        $('design-bg-inside').checked = false;
        $('design-bg-strength').value = 40;
        $('bg-options').hidden = true;
        $('bg-message').textContent = '';
        clearedShape = null;
    }

    function fillControls() {
        for (const [key, id] of Object.entries(FIELDS)) $(id).value = design[key];
        $('design-logo').value = '';
    }

    async function readLogo(file) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
            throw new Error('Choose a PNG, JPEG or WebP image.');
        }
        if (file.size > 5 * 1024 * 1024) throw new Error('Choose an image under 5 MB.');
        const bitmap = await createImageBitmap(file).catch(() => {
            throw new Error('That image could not be opened.');
        });
        return encode(bitmap);
    }

    for (const [key, id] of Object.entries(FIELDS)) {
        $(id).addEventListener('input', () => {
            design[key] = key === 'logoSize' ? Number($(id).value) : $(id).value;
            say('Not saved yet.');
            render();
        });
    }
    $('design-remove-bg').addEventListener('change', applyBackground);
    $('design-bg-inside').addEventListener('change', applyBackground);
    $('design-bg-strength').addEventListener('change', applyBackground);

    $('design-logo').addEventListener('change', async (e) => {
        const [file] = e.target.files;
        if (!file) return;
        try {
            const added = await readLogo(file);
            restorePatch();
            original = added;
            design.logo = original;
            resetBackgroundControls();
            say('Logo added.');
            render();
        } catch (error) {
            say(error.message);
        }
    });

    $('design-logo-bg').addEventListener('change', (e) => {
        clearedShape = null; // The choice is now the user's.
        setLogoBackground(e.target.value);
        say('Not saved yet.');
        render();
    });
    $('design-logo-shape').addEventListener('change', (e) => {
        design.logoShape = e.target.value;
        say('Not saved yet.');
        render();
    });
    $('design-logo-color').addEventListener('input', (e) => {
        design.logoColor = e.target.value;
        say('Not saved yet.');
        render();
    });

    $('remove-logo').addEventListener('click', () => {
        restorePatch();
        design.logo = null;
        original = null;
        $('design-logo').value = '';
        resetBackgroundControls();
        say('Not saved yet.');
        render();
    });

    $('presets').replaceChildren(...Object.entries(PRESETS).map(([label, preset]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'chip';
        button.textContent = label;
        button.addEventListener('click', () => {
            for (const key of STYLE_KEYS) design[key] = preset[key];
            fillControls();
            say('Not saved yet.');
            render();
        });
        return button;
    }));

    $('save-design').addEventListener('click', async () => {
        if (!scans && !window.confirm('This design failed the scan check. Save it anyway?')) return;
        try {
            const id = linkId;
            const result = await window.dashboardApi(`/api/links/${id}/design`, { method: 'PATCH', body: { design } });
            say(`Design saved as version ${result.revision}.`);
            await window.qrRevisions?.show(id);
        } catch (error) {
            say(error.message);
        }
    });

    async function download(extension, chosen = design, suffix = '') {
        if (!window.QRCodeStyling) return say('The QR library did not load. Reload the page.');
        try {
            let blob;
            if (extension === 'svg') {
                blob = await drawSvg(1024, chosen);
            } else {
                const canvas = await drawCanvas(1024, chosen);
                blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
            }
            const anchor = document.createElement('a');
            anchor.href = URL.createObjectURL(blob);
            anchor.download = `${name.replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'QR_Code'}${suffix}.${extension}`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(anchor.href), 5000);
        } catch (error) {
            say(error.message || 'The download did not work.');
        }
    }
    $('download-qr').addEventListener('click', () => download('png'));
    $('download-svg').addEventListener('click', () => download('svg'));

    window.qrDesigner = {
        show(link, shortUrl) {
            linkId = link.id;
            url = shortUrl;
            name = link.title;
            design = { ...PLAIN, ...(link.design || {}) };
            original = design.logo;
            resetBackgroundControls();
            fillControls();
            say('');
            render();
        },
        // Used by the saved versions list.
        drawCanvas: (size, chosen) => drawCanvas(size, { ...PLAIN, ...chosen }),
        drawSvg: (size, chosen = design) => drawSvg(size, { ...PLAIN, ...chosen }),
        download: (extension, chosen, suffix) => download(extension, { ...PLAIN, ...chosen }, suffix),
        // Puts a saved version in the editor without saving it.
        edit(chosen) {
            design = { ...PLAIN, ...chosen };
            original = design.logo;
            resetBackgroundControls();
            fillControls();
            say('Loaded into the editor. Save to make it the current design.');
            render();
        },
    };
})();
