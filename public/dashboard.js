const $ = (id) => document.getElementById(id);
const shortUrl = (link) => `${window.location.origin}/r/${link.slug}`;

let editingId = null;
let openId = null;
let chart = null;

// Calls the API. Sends the user to the login page if the session has ended.
async function api(path, { method = 'GET', body } = {}) {
    const options = { method };
    if (method === 'POST' || method === 'PATCH') {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(body ?? {});
    }
    let response;
    try {
        response = await fetch(path, options);
    } catch {
        throw new Error('Could not reach the server');
    }
    if (response.status === 401) {
        window.location.href = 'login.html';
        throw new Error('Please log in');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
}

const showMessage = (text) => { $('message').textContent = text; };

// Text is always added as text, so saved or visitor-supplied values cannot run as HTML.
function cell(row, content, className) {
    const td = row.insertCell();
    if (className) td.className = className;
    td.append(content);
    return td;
}

function button(label, onClick) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'secondary';
    el.textContent = label;
    el.addEventListener('click', async () => {
        showMessage('');
        try {
            await onClick();
        } catch (error) {
            showMessage(error.message);
        }
    });
    return el;
}

async function loadLinks() {
    const { links } = await api('/api/links');
    $('links').replaceChildren();
    $('empty').hidden = links.length > 0;
    $('table-box').hidden = links.length === 0;

    for (const link of links) {
        const row = $('links').insertRow();
        cell(row, link.title);
        cell(row, link.destination_url, 'url').title = link.destination_url;
        cell(row, String(link.scan_count));
        const badge = document.createElement('span');
        badge.className = link.is_active ? 'badge' : 'badge paused';
        badge.textContent = link.is_active ? 'Active' : 'Paused';
        cell(row, badge);

        const actions = document.createElement('div');
        actions.className = 'actions';
        actions.append(
            button('View', () => showDetails(link.id)),
            button('Edit', () => startEdit(link)),
            button(link.is_active ? 'Pause' : 'Resume', async () => {
                await api(`/api/links/${link.id}`, { method: 'PATCH', body: { is_active: !link.is_active } });
                await loadLinks();
            }),
            button('Delete', () => deleteLink(link)),
        );
        cell(row, actions);
    }
}

async function deleteLink(link) {
    const sure = window.confirm(
        `Delete "${link.title}" and all its scan data? Printed codes will stop working. This cannot be undone.`,
    );
    if (!sure) return;
    await api(`/api/links/${link.id}`, { method: 'DELETE' });
    if (openId === link.id) closeDetails();
    if (editingId === link.id) stopEdit();
    await loadLinks();
}

function startEdit(link) {
    editingId = link.id;
    $('title').value = link.title;
    $('destination').value = link.destination_url;
    $('form-title').textContent = 'Edit QR code (the printed code stays the same)';
    $('save').textContent = 'Save';
    $('cancel-edit').hidden = false;
    $('title').focus();
}

function stopEdit() {
    editingId = null;
    $('link-form').reset();
    $('form-title').textContent = 'Create a tracked QR code';
    $('save').textContent = 'Create';
    $('cancel-edit').hidden = true;
}

async function showDetails(id) {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const stats = await api(`/api/links/${id}/stats?tz=${encodeURIComponent(timeZone)}`);
    openId = id;
    $('details').hidden = false;
    $('details-title').textContent = stats.link.title;

    const url = shortUrl(stats.link);
    $('short-url').textContent = url;
    $('short-url').href = url;
    $('qr-image').replaceChildren();
    if (window.QRCode) {
        new QRCode($('qr-image'), { text: url, width: 220, height: 220, colorDark: '#000', colorLight: '#fff' });
    }

    $('total').textContent = stats.total;
    $('unique').textContent = stats.unique_visitors;
    drawChart(stats.daily);

    $('scans').replaceChildren();
    $('no-scans').hidden = stats.recent.length > 0;
    $('scans-box').hidden = stats.recent.length === 0;
    for (const scan of stats.recent) {
        const row = $('scans').insertRow();
        cell(row, new Date(scan.scanned_at).toLocaleString());
        cell(row, scan.device_type);
        cell(row, scan.os);
        cell(row, scan.browser);
        cell(row, [scan.city, scan.country].filter(Boolean).join(', ') || 'Unknown');
    }
    $('details').scrollIntoView({ behavior: 'smooth' });
}

function drawChart(daily) {
    chart?.destroy();
    if (!window.Chart) return;
    chart = new Chart($('chart'), {
        type: 'bar',
        data: {
            labels: daily.map((d) => d.day.slice(5)),
            datasets: [{ label: 'Scans', data: daily.map((d) => d.scans), backgroundColor: '#FFC75F' }],
        },
        options: {
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { ticks: { color: '#fff' } },
                y: { beginAtZero: true, ticks: { color: '#fff', precision: 0 } },
            },
        },
    });
}

function closeDetails() {
    openId = null;
    $('details').hidden = true;
}

$('link-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showMessage('');
    const body = { title: $('title').value, destination_url: $('destination').value };
    const id = editingId;
    $('save').disabled = true;
    try {
        const { link } = id
            ? await api(`/api/links/${id}`, { method: 'PATCH', body })
            : await api('/api/links', { method: 'POST', body });
        stopEdit();
        await loadLinks();
        showMessage(id ? 'Saved.' : 'Created.');
        if (!id || openId === id) await showDetails(link.id);
    } catch (error) {
        showMessage(error.message);
    } finally {
        $('save').disabled = false;
    }
});

$('cancel-edit').addEventListener('click', stopEdit);
$('close-details').addEventListener('click', closeDetails);

$('download-qr').addEventListener('click', () => {
    const canvas = $('qr-image').querySelector('canvas');
    if (!canvas) return showMessage('The QR code library did not load. Reload the page.');
    // A white margin around the code helps phone cameras read it.
    const margin = 24;
    const output = document.createElement('canvas');
    output.width = canvas.width + margin * 2;
    output.height = canvas.height + margin * 2;
    const context = output.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, output.width, output.height);
    context.drawImage(canvas, margin, margin);
    const anchor = document.createElement('a');
    anchor.href = output.toDataURL('image/png');
    anchor.download = `${$('details-title').textContent.replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'QR_Code'}.png`;
    anchor.click();
});

$('logout').addEventListener('click', async () => {
    try {
        await api('/api/logout', { method: 'POST' });
        window.location.href = 'login.html';
    } catch (error) {
        showMessage(error.message);
    }
});

$('local-warning').hidden = !['localhost', '127.0.0.1'].includes(window.location.hostname);
loadLinks().catch((error) => showMessage(error.message));
