document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = document.getElementById('message');
    message.textContent = '';
    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: document.getElementById('password').value }),
        });
        if (response.ok) {
            window.location.href = 'dashboard.html';
            return;
        }
        const data = await response.json().catch(() => ({}));
        message.textContent = data.error || 'Could not log in';
    } catch {
        message.textContent = 'Could not reach the server';
    }
});
