const $ = (id) => document.getElementById(id);

async function api(path, body) {
    const options = body
        ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {};
    const response = await fetch(path, options);
    if (response.status === 401) window.location.href = 'login.html';
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
}

// Text is always added as text, so saved or visitor-supplied values cannot run as HTML.
function addRow(table, values) {
    const row = $(table).insertRow();
    for (const value of values) row.insertCell().append(value);
}

function toggle(path, disabled, what) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = disabled ? 'Enable' : 'Disable';
    button.addEventListener('click', async () => {
        if (!window.confirm(`${button.textContent} ${what}?`)) return;
        try {
            await api(path, { disabled: !disabled });
            await load();
        } catch (error) {
            $('message').textContent = error.message;
        }
    });
    return button;
}

async function load() {
    const { users, links } = await api('/api/admin/overview');
    $('links').replaceChildren();
    $('users').replaceChildren();
    for (const link of links) {
        addRow('links', [
            link.slug, link.owner || 'No owner', link.destination_url, String(link.report_count),
            link.latest_report || '-',
            toggle(`/api/admin/links/${link.id}`, link.disabled_by_admin, `code ${link.slug}`),
        ]);
    }
    for (const user of users) {
        addRow('users', [
            user.name, user.email, String(user.link_count),
            user.is_admin ? 'Admin' : toggle(`/api/admin/users/${user.id}`, user.is_disabled, user.email),
        ]);
    }
}

load().catch((error) => { $('message').textContent = error.message; });
