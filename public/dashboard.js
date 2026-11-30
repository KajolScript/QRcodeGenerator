const $ = (id) => document.getElementById(id);
const shortUrl = (link) => `${window.location.origin}/r/${link.slug}`;

let editingId = null;
let openId = null;
let chart = null;
let hourChart = null;
let settings = { lead_form_available: false, retention_days: null };

const FORM_LABELS = { off: 'Off', optional: 'Optional', required: 'Required' };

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
        cell(row, String(link.lead_count));
        cell(row, FORM_LABELS[link.form_mode]);
        const badge = document.createElement('span');
        badge.className = link.is_active ? 'badge' : 'badge paused';
        badge.textContent = link.is_active ? 'Active' : 'Paused';
        if (link.disabled_by_admin) {
            badge.className = 'badge paused';
            badge.textContent = 'Disabled by admin';
        }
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
        `Delete "${link.title}" with all its scans and leads? Printed codes will stop working. This cannot be undone.`,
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
    $('form-mode').value = link.form_mode;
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
    chart?.destroy();
    chart = drawChart('chart', stats.daily.map((d) => d.day.slice(5)), stats.daily.map((d) => d.scans));
    hourChart?.destroy();
    hourChart = drawChart('hour-chart', stats.hourly.map((_, hour) => `${hour}:00`), stats.hourly);
    showBreakdowns(stats.breakdowns);
    await showLeads(id);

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

function showBreakdowns(breakdowns) {
    const titles = { device: 'Device', os: 'System', browser: 'Browser', country: 'Country', city: 'City' };
    $('breakdowns').replaceChildren(...Object.entries(titles).map(([key, title]) => {
        const box = document.createElement('div');
        const heading = document.createElement('h3');
        heading.textContent = title;
        const list = document.createElement('ul');
        for (const { label, scans } of breakdowns[key]) {
            const item = document.createElement('li');
            const name = document.createElement('span');
            name.textContent = label;
            const count = document.createElement('strong');
            count.textContent = scans;
            item.append(name, count);
            list.append(item);
        }
        if (!breakdowns[key].length) list.textContent = 'No data yet';
        box.append(heading, list);
        return box;
    }));
}

async function showLeads(id) {
    const { total, leads } = await api(`/api/links/${id}/leads`);
    $('leads').replaceChildren();
    $('no-leads').hidden = total > 0;
    $('leads-box').hidden = total === 0;
    $('export-csv').hidden = total === 0;
    $('export-csv').href = `/api/links/${id}/leads.csv`;
    $('lead-note').hidden = total === 0;
    $('lead-note').textContent = [
        total > leads.length ? `Showing the latest ${leads.length} of ${total}. The CSV has all of them.` : '',
        settings.retention_days ? `Leads are deleted after ${settings.retention_days} days.` : '',
        'Exported files are not deleted automatically.',
    ].filter(Boolean).join(' ');

    for (const lead of leads) {
        const row = $('leads').insertRow();
        cell(row, new Date(lead.consented_at).toLocaleString());
        cell(row, lead.name);
        cell(row, lead.phone || '-');
        cell(row, lead.email || '-');
        cell(row, [lead.city, lead.country].filter(Boolean).join(', ') || 'Unknown');
        cell(row, button('Delete', async () => {
            if (!window.confirm(`Delete the details for "${lead.name}"? This cannot be undone.`)) return;
            await api(`/api/leads/${lead.id}`, { method: 'DELETE' });
            await loadLinks();
            await showLeads(id);
        }));
    }
}

function drawChart(canvasId, labels, values) {
    if (!window.Chart) return null;
    return new Chart($(canvasId), {
        type: 'bar',
        data: {
            labels,
            datasets: [{ label: 'Scans', data: values, backgroundColor: '#FFC75F' }],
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
    // Left out when unavailable, so editing other fields still works.
    if (settings.lead_form_available || $('form-mode').value === 'off') body.form_mode = $('form-mode').value;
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
        await api('/api/auth/logout', { method: 'POST' });
        window.location.href = 'login.html';
    } catch (error) {
        showMessage(error.message);
    }
});

$('local-warning').hidden = !['localhost', '127.0.0.1'].includes(window.location.hostname);
function applySettings(next) {
    settings = next;
    $('who').textContent = settings.name;
    $('admin-link').hidden = !settings.is_admin;
    $('privacy-contact').value = settings.privacy_contact;
    $('retention-days').value = settings.retention_days ?? '';
    $('form-unavailable').hidden = settings.lead_form_available;
    for (const option of $('form-mode').options) {
        option.disabled = option.value !== 'off' && !settings.lead_form_available;
    }
}

$('privacy-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        applySettings(await api('/api/settings', {
            method: 'PATCH',
            body: { privacy_contact: $('privacy-contact').value, retention_days: Number($('retention-days').value) },
        }));
        $('privacy-message').textContent = 'Saved.';
    } catch (error) {
        $('privacy-message').textContent = error.message;
    }
});

async function start() {
    applySettings(await api('/api/settings'));
    await loadLinks();
}

start().catch((error) => showMessage(error.message));
