// The QR designer on the dashboard. Uses the qr-code-styling library.
(() => {
    const $ = (id) => document.getElementById(id);
    const PLAIN = {
        color: '#000000', eyeColor: '#000000', background: '#ffffff',
        dots: 'square', corners: 'square', cornerDots: 'square', logo: null, logoSize: 0.3,
    };
    const PRESETS = {
        Classic: PLAIN,
        Indigo: { color: '#312e81', eyeColor: '#4338ca', background: '#ffffff', dots: 'rounded', corners: 'extra-rounded', cornerDots: 'dot' },
        Forest: { color: '#14532d', eyeColor: '#166534', background: '#f0fdf4', dots: 'dots', corners: 'extra-rounded', cornerDots: 'dot' },
        Sunset: { color: '#7c2d12', eyeColor: '#9f1239', background: '#fff7ed', dots: 'classy-rounded', corners: 'extra-rounded', cornerDots: 'square' },
    };
    const FIELDS = {
        color: 'design-color', eyeColor: 'design-eye', background: 'design-background',
        dots: 'design-dots', corners: 'design-corners', cornerDots: 'design-corner-dots', logoSize: 'design-logo-size',
    };

    let design = { ...PLAIN };
    let url = '';
    let linkId = null;
    let name = 'QR_Code';

    function options(size, type = 'canvas') {
        return {
            width: size,
            height: size,
            type,
            data: url,
            margin: Math.round(size * 0.05), // A clear border helps cameras find the code.
            image: design.logo || undefined,
            // The highest error correction lets the code survive a logo over its middle.
            qrOptions: { errorCorrectionLevel: design.logo ? 'H' : 'Q' },
            dotsOptions: { type: design.dots, color: design.color },
            cornersSquareOptions: { type: design.corners, color: design.eyeColor },
            cornersDotOptions: { type: design.cornerDots, color: design.eyeColor },
            backgroundOptions: { color: design.background },
            imageOptions: { hideBackgroundDots: true, imageSize: design.logoSize, margin: Math.round(size * 0.015) },
        };
    }

    function render() {
        const box = $('qr-image');
        box.replaceChildren();
        if (!window.QRCodeStyling) {
            box.textContent = 'The QR library did not load. Reload the page.';
            return;
        }
        new window.QRCodeStyling(options(280)).append(box);
        $('remove-logo').hidden = !design.logo;
        $('logo-size-row').hidden = !design.logo;
    }

    function fillControls() {
        for (const [key, id] of Object.entries(FIELDS)) $(id).value = design[key];
        $('design-logo').value = '';
    }

    const say = (text) => { $('design-message').textContent = text; };

    // Shrinks the chosen picture in the browser, so only a small copy is saved.
    async function readLogo(file) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
            throw new Error('Choose a PNG, JPEG or WebP image.');
        }
        if (file.size > 5 * 1024 * 1024) throw new Error('Choose an image under 5 MB.');
        const bitmap = await createImageBitmap(file).catch(() => {
            throw new Error('That image could not be opened.');
        });
        for (const max of [320, 240, 180, 128]) {
            const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const data = canvas.toDataURL('image/png');
            if (data.length < 150000) return data;
        }
        throw new Error('That image is too detailed. Try a simpler logo.');
    }

    for (const [key, id] of Object.entries(FIELDS)) {
        $(id).addEventListener('input', () => {
            design[key] = key === 'logoSize' ? Number($(id).value) : $(id).value;
            say('Not saved yet.');
            render();
        });
    }

    $('design-logo').addEventListener('change', async (e) => {
        const [file] = e.target.files;
        if (!file) return;
        try {
            design.logo = await readLogo(file);
            say('Logo added. Scan the preview with your phone, then save.');
            render();
        } catch (error) {
            say(error.message);
        }
    });

    $('remove-logo').addEventListener('click', () => {
        design.logo = null;
        $('design-logo').value = '';
        say('Not saved yet.');
        render();
    });

    $('presets').replaceChildren(...Object.entries(PRESETS).map(([label, preset]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'chip';
        button.textContent = label;
        button.addEventListener('click', () => {
            // A preset changes colours and shapes, and keeps the chosen logo.
            design = { ...design, ...preset, logo: design.logo, logoSize: design.logoSize };
            fillControls();
            say('Not saved yet.');
            render();
        });
        return button;
    }));

    $('save-design').addEventListener('click', async () => {
        try {
            await window.dashboardApi(`/api/links/${linkId}/design`, { method: 'PATCH', body: { design } });
            say('Design saved.');
        } catch (error) {
            say(error.message);
        }
    });

    async function download(extension) {
        if (!window.QRCodeStyling) return say('The QR library did not load. Reload the page.');
        const code = new window.QRCodeStyling(options(1024, extension === 'svg' ? 'svg' : 'canvas'));
        await code.download({ name: name.replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'QR_Code', extension });
    }
    $('download-qr').addEventListener('click', () => download('png'));
    $('download-svg').addEventListener('click', () => download('svg'));

    window.qrDesigner = {
        show(link, shortUrl) {
            linkId = link.id;
            url = shortUrl;
            name = link.title;
            design = { ...PLAIN, ...(link.design || {}) };
            fillControls();
            say('');
            render();
        },
    };
})();
