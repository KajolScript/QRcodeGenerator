const token = window.location.hash.slice(1);
// Remove the token from the address bar and history.
window.history.replaceState(null, '', window.location.pathname);

document.getElementById('password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = document.getElementById('message');
    const password = document.getElementById('password').value;
    if (password !== document.getElementById('again').value) {
        message.textContent = 'The passwords do not match.';
        return;
    }
    try {
        const response = await fetch('/api/auth/set-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, password }),
        });
        if (response.ok) {
            window.location.href = 'dashboard.html';
            return;
        }
        const data = await response.json().catch(() => ({}));
        message.textContent = data.error || 'Something went wrong';
    } catch {
        message.textContent = 'Could not reach the server';
    }
});
