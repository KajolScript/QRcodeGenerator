// The list of saved QR designs for the open code.
(() => {
    const $ = (id) => document.getElementById(id);
    let linkId = null;
    let oldest = null;
    let current = null; // The number of the newest saved version.
    let request = 0;

    const say = (text) => { $('version-message').textContent = text; };

    function button(label, onClick) {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'secondary';
        element.textContent = label;
        element.addEventListener('click', async () => {
            say('');
            try {
                await onClick();
            } catch (error) {
                say(error.message);
            }
        });
        return element;
    }

    function card({ revision, design, created_at: createdAt }) {
        const box = document.createElement('article');
        box.className = 'version';
        const picture = document.createElement('div');
        picture.className = 'version-picture';
        window.qrDesigner.drawCanvas(300, design)
            .then((canvas) => picture.replaceChildren(canvas))
            .catch(() => { picture.textContent = 'Preview unavailable'; });

        const title = document.createElement('p');
        const strong = document.createElement('strong');
        strong.textContent = `Version ${revision}`;
        title.append(strong);
        if (revision === current) {
            const badge = document.createElement('span');
            badge.className = 'badge';
            badge.textContent = 'Latest';
            title.append(' ', badge);
        }
        const when = document.createElement('p');
        when.className = 'hint';
        when.textContent = new Date(createdAt).toLocaleString();

        const actions = document.createElement('div');
        actions.className = 'actions';
        actions.append(
            button('PNG', () => window.qrDesigner.download('png', design, `_v${revision}`)),
            button('SVG', () => window.qrDesigner.download('svg', design, `_v${revision}`)),
            button('Edit', () => {
                window.qrDesigner.edit(design);
                document.querySelector('.designer').scrollIntoView({ behavior: 'smooth' });
            }),
        );
        if (revision !== current) {
            // Restoring saves a copy as the newest version, so nothing is lost.
            actions.append(button('Restore', async () => {
                const id = linkId;
                await window.dashboardApi(`/api/links/${id}/design`, { method: 'PATCH', body: { design } });
                window.qrDesigner.edit(design);
                await show(id);
                say(`Version ${revision} restored.`);
            }));
        }
        box.append(picture, title, when, actions);
        return box;
    }

    async function load(before) {
        const mine = ++request;
        const query = before ? `?before=${before}` : '';
        const page = await window.dashboardApi(`/api/links/${linkId}/revisions${query}`);
        if (mine !== request) return; // Another code was opened meanwhile.
        if (!before) {
            current = page.revisions[0]?.revision ?? null;
            $('version-list').replaceChildren();
        }
        $('version-list').append(...page.revisions.map(card));
        oldest = page.revisions.at(-1)?.revision ?? oldest;
        $('version-count').textContent = page.total ? `(${page.total})` : '';
        $('no-versions').hidden = page.total > 0;
        $('more-versions').hidden = !page.more;
    }

    async function show(id) {
        linkId = id;
        oldest = null;
        say('');
        $('version-list').replaceChildren();
        $('more-versions').hidden = true;
        await load(null);
    }

    $('more-versions').addEventListener('click', () => load(oldest).catch((error) => say(error.message)));

    window.qrRevisions = { show };
})();
