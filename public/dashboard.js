const $ = (id) => document.getElementById(id);
const shortUrl = (link) => `${window.location.origin}/r/${link.slug}`;

let editingId = null;
let openId = null;
let chart = null;
let hourChart = null;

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

// The designer saves through the same helper.
window.dashboardApi = api;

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
        `Delete "${link.title}" with all its scan records? Printed codes will stop working. This cannot be undone.`,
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
    window.qrDesigner.show(stats.link, url);
    window.qrRevisions.show(id).catch((error) => showMessage(error.message));

    $('total').textContent = stats.total;
    $('unique').textContent = stats.unique_visitors;
    chart?.destroy();
    chart = drawChart('chart', stats.daily.map((d) => d.day.slice(5)), stats.daily.map((d) => d.scans));
    hourChart?.destroy();
    hourChart = drawChart('hour-chart', stats.hourly.map((_, hour) => `${hour}:00`), stats.hourly);
    showBreakdowns(stats.breakdowns);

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

function drawChart(canvasId, labels, values) {
    if (!window.Chart) return null;
    return new Chart($(canvasId), {
        type: 'bar',
        data: {
            labels,
            datasets: [{ label: 'Scans', data: values, backgroundColor: '#6366f1', borderRadius: 4 }],
        },
        options: {
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { ticks: { color: '#475569' }, grid: { display: false } },
                y: { beginAtZero: true, ticks: { color: '#475569', precision: 0 } },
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

$('logout').addEventListener('click', async () => {
    try {
        await api('/api/auth/logout', { method: 'POST' });
        // The login page also signs out of Clerk, when Clerk is in use.
        window.location.href = 'login.html?signout=1';
    } catch (error) {
        showMessage(error.message);
    }
});

$('local-warning').hidden = !['localhost', '127.0.0.1'].includes(window.location.hostname);

async function start() {
    // Both are requested together, so the page fills sooner.
    const [account] = await Promise.all([api('/api/settings'), loadLinks()]);
    $('who').textContent = account.name;
    $('admin-link').hidden = !account.is_admin;
}

start().catch((error) => showMessage(error.message));
